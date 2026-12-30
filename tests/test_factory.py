"""Full HTTP fixtures with disposable accounts and simulated screens only."""
import json, os, sys, tempfile, threading, unittest, urllib.request, urllib.error, http.cookiejar
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from http.server import ThreadingHTTPServer
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "backend"))
temp = tempfile.TemporaryDirectory()
os.environ["ALTERMATER_DATA"] = temp.name
if os.environ.get("TEST_PG") == "1":
    assert os.environ["ALTERMATER_PG_DB"] == "factory_test"
    assert os.environ["ALTERMATER_PG_HOST"].startswith("/tmp/bench-pg-")
else:
    os.environ["ALTERMATER_DB"] = "sqlite"
import app_db as db, auth, server
from core import store, device_access
assert Path(db.__file__).resolve().parent == root/"backend" and Path(db.DB_PATH).parent == Path(temp.name)
TEST = "factory-test@tfx1.local"
USER = "example@example.invalid"
MAC = "02:00:00:00:01:11"
BUSY = "02:00:00:00:02:22"
OFF = "02:00:00:00:03:33"
URL = "/api/v1/portal/factory"
PW = "disposable-fixture-qa"


def boot():
    store.configure(temp.name)
    for address, role in [(TEST,"factory_test"), (USER,"customer")]:
        db.create_account(address,auth.hash_password(PW),"Lab",role=role,plan="team")
    for m in (MAC, BUSY, OFF):
        device_access.register(Path(temp.name)/"device-keys",m,device_access.digest("b"*64))
        db.touch_device(m,"tfx1-0.4.17")
        store.select_device(m)
        store.current()["device"].update(mac=m,fw="tfx1-0.4.17",last_seen=db.now() if m!=OFF else 0)
        store.save()
    db.ex("UPDATE devices SET account_id=?,name='customer private' WHERE mac=?", (db.by_email(USER)["id"],BUSY))
    db.ex("UPDATE devices SET last_seen=0 WHERE mac=?",(OFF,))
    class Quiet(server.Handler):
        def log_message(self, *args): pass
    return ThreadingHTTPServer(("127.0.0.1",0),Quiet)


class Client:
    def __init__(self,email=None):
        self.client = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        if email:
            assert self.call("/api/v1/auth/login",{"email":email,"password":PW})[0] == 200

    def call(self,path=URL,body=None,device=False):
        req = urllib.request.Request(base+path, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Content-Type":"application/json"})
        if device:
            req.add_header("X-TFX-Device-Key","b"*64)
        try:
            resp = self.client.open(req,timeout=5)
        except urllib.error.HTTPError as err:
            resp = err
        with resp:
            return resp.status,json.load(resp)

    def action(self,action,mac=MAC,**extra):
        return self.call(URL, dict(action=action,mac=mac,**extra))


def setUpModule():
    global base, httpd
    httpd = boot()
    base = "http://127.0.0.1:%d" % httpd.server_port
    threading.Thread(target=httpd.serve_forever,daemon=True).start()


def tearDownModule():
    httpd.shutdown()
    httpd.server_close()
    db._LOCAL.close()
    temp.cleanup()


class Factory(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(server, "_lan_ip", return_value="127.0.0.1"))
        db.ex("UPDATE devices SET account_id=0,bind_code='',bind_deadline=0 WHERE mac=?",(MAC,))
        self.test = Client(TEST)
        self.buyer = Client(USER)
        self.addCleanup(lambda: self.test.call("/api/v1/auth/logout",{}))
        self.addCleanup(lambda: self.buyer.call("/api/v1/auth/logout",{}))

    def sync(self,rev=0):
        path="/api/v1/device/sync?mac="+MAC+"&fw=tfx1-0.4.17&pairing=1&offline_pairing=2&cap=ack1&page_layout=1&rev="+str(rev)
        status,body = Client().call(path,device=True)
        self.assertEqual(status,200)
        return body

    def poll(self, mac=MAC, rev=0, ack="", reminders=1):
        path = ("/api/v1/device/sync?mac="+mac+"&fw=tfx1-0.4.18&pairing=1&offline_pairing=2"
                "&cap=ack1&page_layout=1&voice16=1&speech=1&reminders="+str(reminders)+"&ack="+ack)
        if rev is not None:
            path += "&rev="+str(rev)
        status, data = Client().call(path, device=True)
        self.assertEqual(status, 200)
        return data

    def admin(self, endpoint="state", body=None, mac=MAC):
        client = self.buyer if mac == BUSY else self.test
        status, data = client.call("/api/v1/admin/"+endpoint+"?mac="+mac, body)
        self.assertEqual(status, 200)
        return data

    def test_compact_trial_pairing_commands_and_reminders(self):
        original = self.poll()
        self.assertEqual(self.test.action("open")[0], 200)
        first = self.poll(rev=original["rev"])
        self.assertTrue(first["changed"])
        self.assertTrue(first["local_reminders"])
        self.assertEqual(first["pairing_code"], "")
        idle = self.poll(rev=first["rev"])
        self.assertFalse(idle["changed"])
        self.assertEqual(idle["pairing_code"], "")
        self.assertLess(len(json.dumps(idle)), 300)
        self.assertTrue(self.test.call()[1]["active"]["applied"])

        self.assertEqual(self.test.action("pairing")[0], 200)
        pairing = self.poll(rev=first["rev"])
        self.assertTrue(pairing["changed"])
        still_pairing = self.poll(rev=pairing["rev"])
        self.assertFalse(still_pairing["changed"])
        self.assertEqual(still_pairing["pairing_code"], original["pairing_code"])
        self.assertEqual(self.test.action("resume")[0], 200)
        resumed = self.poll(rev=pairing["rev"])
        self.assertTrue(resumed["changed"])
        self.assertEqual(resumed["pairing_code"], "")

        self.admin("chime", {"test":True})
        offer = self.poll(rev=resumed["rev"])
        self.assertTrue(offer["changed"])
        self.assertTrue(offer["cmd"][0].startswith("CHIME:"))
        retry = self.poll(rev=offer["rev"])
        self.assertEqual(retry["cmd_id"], offer["cmd_id"])
        self.assertFalse(self.poll(rev=offer["rev"], ack=offer["cmd_id"])["changed"])
        self.admin("timer", {"action":"start","total_sec":120,"label":"Fixture"})
        ticking = self.poll(rev=offer["rev"])
        self.assertEqual(ticking["timers"][0]["label"], "Fixture")
        self.assertFalse(self.poll(rev=ticking["rev"])["changed"])
        legacy = self.poll(rev=ticking["rev"], reminders=0)
        self.assertTrue(legacy["changed"])
        self.assertFalse(legacy["local_reminders"])
        self.assertEqual(self.test.action("end")[0], 200)
        real = self.poll(rev=legacy["rev"])
        self.assertTrue(real["changed"])
        for key in ("timers","cmd","pairing_code"):
            self.assertEqual(real[key], original[key])

    def test_only_valid_hardware_revision_is_exposed(self):
        self.assertEqual(self.test.action("open")[0], 200)
        for mac in (MAC, BUSY):
            frame = self.poll(mac, 0)
            self.assertNotEqual(frame["rev"], 0)
            self.assertEqual(self.admin(mac=mac)["device"]["reported_rev"], 0)
            self.poll(mac, frame["rev"])
            self.assertEqual(self.admin(mac=mac)["device"]["reported_rev"], frame["rev"])
            for invalid in (None, "private-probe-sentinel", "1&rev=1", "2147483648", "-1", "1.2"):
                self.poll(mac, 42)
                self.assertEqual(self.admin(mac=mac)["device"]["reported_rev"], 42)
                self.poll(mac, invalid)
                state = self.admin(mac=mac)
                self.assertNotIn("reported_rev", state["device"])
                for private in ("cmd", "_agent_link", "_firmware_update", "_page_revision"):
                    self.assertNotIn(private, state)
                self.assertNotIn("private-probe-sentinel", str(state))
                self.assertIsNone(server.SYNC_LOG[-1]["rev_in"])
        self.assertFalse(self.test.call()[1]["active"]["applied"])

    def test_old_touch_cannot_override_browser_face(self):
        start = self.admin(mac=BUSY)
        face = "analog" if start["face"] != "analog" else "rings"
        result = self.admin("face", {"face":face}, BUSY)
        self.assertGreater(result["rev"], start["rev"])
        def event(rev, **values):
            payload = dict(mac=BUSY, rev=rev, **values)
            self.assertEqual(Client().call("/api/v1/device/event", payload, device=True)[0], 200)
        other = "weather" if start["pages"]["current"] != "weather" else "calendar"
        event(start["rev"], type="face_change", face=start["face"])
        event(start["rev"], type="page_change", page=other)
        state = self.admin(mac=BUSY)
        self.assertEqual(state["face"], face)
        self.assertEqual(state["pages"]["current"], start["pages"]["current"])
        self.assertEqual(state["rev"], result["rev"])
        self.assertNotIn("_page_revision", state)
        repeat = self.admin("face", {"face":face}, BUSY)
        event(result["rev"], type="face_change", face=start["face"])
        self.assertEqual(self.admin(mac=BUSY)["face"], face)
        event(repeat["rev"], type="face_change", face=start["face"])
        self.assertEqual(self.admin(mac=BUSY)["face"], start["face"])

    def test_slow_admin_response_releases_lock_and_keeps_snapshot(self):
        self.assertEqual(self.test.action("open")[0], 200)
        send = server.Handler._json
        with ThreadPoolExecutor(max_workers=2) as pool:
            for endpoint, body in (("state",None), ("page",{"page":"calendar"}), ("face",{"face":"pixel"})):
                with self.subTest(endpoint=endpoint):
                    before = self.admin()
                    entered, release = threading.Event(), threading.Event()
                    def slow(handler, *args, **kwargs):
                        if handler.path.startswith("/api/v1/admin/"+endpoint+"?"):
                            entered.set()
                            release.wait(4)
                        return send(handler, *args, **kwargs)
                    with patch.object(server.Handler, "_json", slow):
                        request = pool.submit(self.admin, endpoint, body)
                        try:
                            self.assertTrue(entered.wait(2))
                            # An independent device must finish while this response is blocked.
                            self.assertIn("rev", pool.submit(self.poll, BUSY).result(timeout=2))
                            if endpoint == "state":
                                self.admin("patch", {"settings":{"brightness":71}})
                            elif endpoint == "page":
                                with store.LOCK:
                                    server.factory_test.display_profile(MAC)["pages"]["current"] = "clock"
                        finally:
                            release.set()
                        result = request.result(timeout=2)
                    if endpoint == "state":
                        self.assertEqual(result["settings"], before["settings"])
                        self.assertEqual(result["rev"], before["rev"])
                        self.assertEqual(self.admin()["settings"]["brightness"], 71)
                    elif endpoint == "page":
                        self.assertEqual(result["pages"]["current"], "calendar")
                    else:
                        self.assertEqual(result["face"], "pixel")

    def test_only_unbound(self):
        status,data = self.test.call()
        self.assertEqual(status,200)
        self.assertEqual({row["mac"] for row in data["devices"]},{MAC,OFF})
        self.assertNotIn("customer private",str(data))
        self.assertNotIn("bind_code",str(data))
        self.assertEqual(self.test.action("start",OFF)[0],409)
        self.assertEqual(self.test.action("start",BUSY)[0],403)
        self.assertEqual(Client().call()[0],401)
        self.assertEqual(self.buyer.call()[0],403)
        self.assertEqual(self.buyer.action("start")[0],403)

    def test_change_location_after_pairing(self):
        from core import geo
        def post(endpoint,body,status=200):
            got, data=self.buyer.call("/api/v1/admin/"+endpoint+"?mac="+BUSY,body)
            self.assertEqual(got,status, data)
            return data
        def sample(address, city, zone):
            reply=dict(success=True,ip=address,city=city, latitude=1.3,longitude=103.8,
                       country_code="SG",timezone={"id":zone})
            with patch.object(geo, "_get_json",return_value=reply) as fetch:
                hit=post("geo/suggest", {"ip":address})["results"][0]
                fetch.assert_called_once_with("https://ipwho.is/"+address,timeout=5)
                self.assertNotIn(address,str(hit))
                return hit["choice"]
        with patch.object(server.weather, "refresh", return_value={}):
            post("geo/suggest", {"ip":"192.168.1.1"},400)
            initial=sample("8.8.8.8","Singapore","Asia/Singapore")
            self.assertEqual(post("location",{"choice":initial})["location"]["city"],"Singapore")
            region=post("timezone",{"tz_id":"America/Chicago"})["location"]
            self.assertEqual(region["city"],"Singapore")
            self.assertIn(region["utc_offset"],(-18000,-21600))
            post("timezone",{"tz_id":"Not/AZone"},400)
            post("timezone",{"utc_offset":20700})
            other=sample("1.1.1.1","New York","America/New_York")
            active=post("location",{"choice":other,"keep_timezone":True})["location"]
            self.assertEqual((active["city"],active["utc_offset"],active["ip"]),("New York",20700,""))
            self.assertEqual(post("location",{"choice":other})["location"]["tz_id"],"America/New_York")
            again=post("timezone",{"tz_id":"Asia/Shanghai"})["location"]
            self.assertEqual(again["utc_offset"],28800)
            self.assertEqual(again["city"],"New York")
            self.assertEqual(json.loads(store._path(BUSY).read_bytes())["location"]["tz_id"],"Asia/Shanghai")

    def test_cannot_take_ownership_or_use_admin(self):
        valid=self.sync()["pairing_code"]
        self.assertEqual(self.test.call("/api/v1/portal/bind",{"code":valid,"mac":MAC})[0],403)
        self.assertEqual(self.test.call("/api/v1/mch/accounts")[0],403)
        self.assertEqual(self.test.call("/api/v1/admin/state?mac="+BUSY)[0],403)
        self.assertEqual(self.test.call("/api/v1/admin/command?mac="+MAC,{"cmd":"REBOOT"})[0],403)
        self.assertEqual(self.test.call("/api/v1/device/bindcode?mac="+MAC)[0],403)
        self.assertEqual(self.test.call("/api/v1/portal/desktop-agent")[0],403)
        self.assertEqual(db.one("SELECT account_id FROM devices WHERE mac=?",(MAC,))["account_id"],0)

    def test_temporary_settings_and_buyers_priority(self):
        original=self.sync()
        code=original["pairing_code"]
        self.assertEqual(self.test.action("start")[0],200)
        self.assertEqual(self.test.action("face",value="rings")[0],200)
        self.assertEqual(self.test.action("brightness",value=80)[0],200)
        self.assertEqual(self.test.action("chime")[0],200)
        trial=self.sync(original["rev"])
        self.assertEqual(trial["pairing_code"],"")
        self.assertFalse(trial["pairing_bound"])
        self.assertEqual(trial["settings"]["brightness"],80)
        self.assertEqual(trial["face"],"rings")
        self.assertEqual(trial["cmd"],["CHIME:westminster"])
        self.assertEqual(db.one("SELECT account_id FROM devices WHERE mac=?",(MAC,))["account_id"],0)
        self.assertEqual(self.buyer.call("/api/v1/portal/bind",{"mac":MAC,"code":code})[0],200)
        self.assertEqual(self.test.action("brightness",value=50)[0],403)
        self.assertIsNone(self.test.call()[1]["active"])
        self.assertNotIn(MAC,str(self.test.call()[1]))
        after=self.sync(trial["rev"])
        self.assertEqual(after["settings"],original["settings"])
        self.assertEqual(after["face"],original["face"])
        self.assertTrue(after["pairing_bound"])
        self.assertNotIn("CHIME:westminster",after["cmd"])
        self.assertEqual(self.buyer.call("/api/v1/admin/state?mac="+MAC)[0],200)

    def test_release(self):
        original=self.sync()
        self.assertEqual(self.test.action("start")[0],200)
        self.assertEqual(self.test.action("brightness",value=0)[0],400)
        self.assertEqual(self.test.action("command",value="REBOOT")[0],400)
        self.assertEqual(self.test.action("page",value="calendar")[0],200)
        frame=self.sync(original["rev"])
        self.assertEqual(frame["pages"]["current"],"calendar")
        self.assertEqual(self.test.action("pairing")[0],200)
        self.assertEqual(self.sync(frame["rev"])["pairing_code"],original["pairing_code"])
        self.assertEqual(self.test.action("end")[0],200)
        self.assertEqual(self.test.action("chime")[0],409)
        self.assertEqual(self.sync(frame["rev"])["pages"],original["pages"])

    def test_shared_customer_portal(self):
        original = self.sync()
        me = "/api/v1/portal/me"
        def control(endpoint, body=None, mac=MAC):
            return self.test.call("/api/v1/admin/"+endpoint+"?mac="+mac,body)
        self.assertEqual(self.test.call(me)[0],200)
        self.assertEqual(self.test.call(me)[1]["devices"],[])
        self.assertNotIn("factory",self.buyer.call(me)[1])
        self.assertEqual(control("state")[0],403)
        self.assertEqual(self.test.action("open",OFF)[0],409)
        self.assertEqual(self.test.action("open",BUSY)[0],403)
        self.assertEqual(self.test.action("open")[0],200)
        self.assertEqual([d["mac"] for d in self.test.call(me)[1]["devices"]],[MAC])
        status, bootstrap = self.test.call(me+"?bootstrap=1")
        self.assertEqual(status, 200)
        self.assertEqual(bootstrap["who"], self.test.call("/api/v1/auth/me")[1])
        self.assertEqual(bootstrap["factory"]["active"]["mac"], MAC)
        self.assertEqual([d["mac"] for d in bootstrap["devices"]], [MAC])
        self.assertNotIn(BUSY, str(bootstrap))
        self.assertNotIn("bind_code", str(bootstrap))
        self.assertEqual(control("state",mac=BUSY)[0],403)
        self.assertEqual(control("firmware",{})[0],403)
        self.assertEqual(control("command",{"cmd":"REBOOT"})[0],403)
        self.assertEqual(control("state")[0],200)
        self.assertEqual(control("face",{"face":"pixel"})[0],200)
        self.assertEqual(control("patch",{"settings":{"brightness":79}})[0],200)
        self.assertEqual(control("locale",{"locale":"zh-CN"})[0],200)
        self.assertEqual(control("command",{"cmd":"SELFTEST"})[0],200)
        self.assertEqual(control("state")[1]["settings"]["brightness"],79)
        frame = self.sync(original["rev"])
        self.assertEqual(frame["cmd"],["SELFTEST"])
        self.assertEqual(frame["face"],"pixel")
        self.assertEqual(frame["settings"]["brightness"],79)
        self.assertEqual(frame["locale"],"zh-CN")
        self.assertEqual(frame["pairing_code"],"")
        self.assertFalse(frame["pairing_bound"])
        self.assertEqual(store._states[MAC]["settings"],original["settings"])
        self.assertEqual(store._states[MAC]["face"],original["face"])
        self.assertEqual(json.loads(store._path(MAC).read_bytes())["settings"],original["settings"])
        self.assertEqual(self.test.action("end")[0],200)
        self.assertEqual(control("state")[0],403)
        after = self.sync(frame["rev"])
        self.assertEqual(after["pairing_code"],original["pairing_code"])
        self.assertEqual(after["locale"],original["locale"])
        self.assertEqual(after["settings"],original["settings"])
        self.assertNotIn("SELFTEST",after["cmd"])
        self.assertEqual(self.test.action("open")[0],200)
        self.assertEqual(control("face",{"face":"analog"})[0],200)
        self.assertEqual(self.buyer.call("/api/v1/portal/bind",{"mac":MAC,"code":original["pairing_code"]})[0],200)
        self.assertEqual(self.test.call(me)[1]["devices"],[])
        self.assertNotIn(MAC, str(self.test.call(me+"?bootstrap=1")[1]))
        self.assertEqual(control("state")[0],403)
        self.assertEqual(control("face",{"face":"rings"})[0],403)
        buyer_state = self.buyer.call("/api/v1/admin/state?mac="+MAC)[1]
        self.assertEqual(buyer_state["face"],original["face"])
        self.assertNotIn("SELFTEST",self.sync()["cmd"])

    def test_expiration_and_logout(self):
        self.assertEqual(self.test.action("start")[0],200)
        self.assertEqual(self.test.action("face",value="analog")[0],200)
        self.test.call("/api/v1/auth/logout",{})
        self.assertTrue(self.sync()["pairing_code"])
        self.test = Client(TEST)
        self.assertEqual(self.test.action("start")[0],200)
        self.assertEqual(self.test.action("face",value="analog")[0],200)
        import time
        with patch("core.factory_test.clock",return_value=time.monotonic()+160):
            self.assertIsNone(self.test.call()[1]["active"])
            self.assertTrue(self.sync()["pairing_code"])

    def test_switch_devices_and_isolate_content(self):
        with store.LOCK:
            store._states[OFF]["device"]["last_seen"] = db.now()
        try:
            self.sync()
            self.assertEqual(self.test.action("open")[0],200)
            def control(mac, name, body=None):
                return self.test.call("/api/v1/admin/"+name+"?mac="+mac,body)
            self.assertEqual(control(MAC,"pages",{"display_order":["clock","todo","market"]})[0],200)
            self.assertEqual(control(MAC,"page",{"page":"todo"})[0],200)
            self.assertEqual(control(MAC,"todos",{"todos":[{"text":"Fixture trial", "done":False}]})[0],200)
            frame=self.sync()
            self.assertEqual(frame["todos"][0]["text"],"Fixture trial")
            self.assertEqual(frame["pages"]["current"],"todo")
            self.assertEqual(self.test.action("open",OFF)[0],200)
            self.assertEqual(control(MAC,"state")[0],403)
            self.assertEqual(control(OFF,"state")[1]["todos"],[])
            self.assertEqual(self.sync(frame["rev"])["todos"],[])
            self.assertEqual(control(OFF,"chime",{"test":True})[0],200)
            self.assertEqual(self.test.action("end",OFF)[0],200)
            self.assertEqual(store._states[OFF]["cmd"],[])
        finally:
            with store.LOCK:
                store._states[OFF]["device"]["last_seen"] = 0


    def test_global_offer(self):
        import hashlib
        fw = Path(temp.name)/"firmware"
        fw.mkdir(exist_ok=True)
        binary = b"fixture TFX1_RELEASE=tfx1-0.4.20\0"
        digest = hashlib.sha256(binary).hexdigest()
        (fw/(digest+".bin")).write_bytes(binary)
        manifest = dict(version="tfx1-0.4.20", size=len(binary), sha256=digest, url="/firmware/"+digest+".bin")
        (fw/"manifest.json").write_text(json.dumps(manifest))
        self.enterContext(patch.object(server,"FW_DIR",str(fw)))
        self.enterContext(patch.object(server,"RELEASE_ORIGIN","https://release.example.invalid"))
        self.enterContext(patch.object(server,"_last_touch",{}))
        other = "second@example.invalid"
        db.create_account(other,auth.hash_password(PW),"Lab2",role="customer",plan="team")
        db.ex("UPDATE devices SET account_id=? WHERE mac=?", (db.by_email(other)["id"],MAC))
        buyers = [(Client(USER),BUSY),(Client(other),MAC)]
        screen = Client()

        def sync(mac, version="0.4.19"):
            status,data=screen.call("/api/v1/device/sync?mac="+mac+"&fw=tfx1-"+version+
                                    "&pairing=1&offline_pairing=2&cap=ack1&page_layout=1&rev=-1",device=True)
            self.assertEqual(status,200)
            self.assertTrue(data["pairing_bound"])
            return data.get("cmd",[])

        endpoint = "/api/v1/admin/firmware?mac="
        for client,mac in buyers:
            self.assertFalse(sync(mac))
            status,response = client.call(endpoint+mac)
            self.assertEqual(status,200)
            offer=response["firmware"]
            self.assertEqual(offer["latest"],"tfx1-0.4.20")
            self.assertTrue(offer["can_update"])
            self.assertEqual(offer["status"],"available")
            self.assertFalse(sync(mac))
        first,second=buyers
        self.assertEqual(first[0].call(endpoint+first[1],{})[0],200)
        self.assertFalse(sync(second[1]))
        self.assertTrue(sync(first[1])[0].startswith("OTA:"))
        self.assertFalse(sync(second[1],"0.4.20"))
        self.assertEqual(second[0].call(endpoint+second[1])[1]["firmware"]["status"],"up_to_date")



    def test_contact_age(self):
        for age, expected in ((0, True), (15, True), (89, True), (90, False), (120, False)):
            self.assertEqual(db.display_online(1000 - age, 1000), expected)
        self.assertFalse(db.display_online(None, 1000))
        self.assertFalse(db.display_online(1001, 1000))

if __name__=="__main__":
    if "--web" in sys.argv:
        httpd=boot()
        print("http://127.0.0.1:%d" % httpd.server_port,flush=True)
        threading.Thread(target=httpd.serve_forever,daemon=True).start()
        sys.stdin.readline()
        tearDownModule()
    else:
        unittest.main(verbosity=2)
