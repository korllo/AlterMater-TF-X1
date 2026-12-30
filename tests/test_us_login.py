"""Offline Chrome tests for the single-file login. All API replies are synthetic."""
from concurrent.futures import ThreadPoolExecutor
from html import escape, unescape
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1] / 'deploy'))
from build_us_fast import PORTAL, render

BROWSER = os.environ.get("CHROME_BIN") or shutil.which("chromium") or shutil.which("google-chrome") or str(
    Path(os.environ.get("ProgramFiles", "")) / "Google/Chrome/Application/chrome.exe")
PAGE = (PORTAL / "login.html").read_text(encoding="utf-8")

FIXTURE = r"""
const q=s=>document.querySelector(s);
const stall=()=>new Promise(()=>{});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check=(value,label)=>{if(!value)throw Error(label)};
const until=async(predicate,label)=>{for(let n=0;n<100;n++){if(predicate())return;await sleep(20)}throw Error(label)};
const paths=[], jumps=[], errors=[], handlers={};
const count=action=>paths.filter(item=>item.action===action).length;
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status});
const visitor=(mail=true)=>respond({ok:true,authed:false,mail});
const msg=()=>q('#msg').textContent;
const email='guest@example.invalid', sample='simulated-only-123';
const enter=()=>{q('#email').value=email;q('#password').value=sample;};
const press=()=>q('#form').requestSubmit();
const fits=()=>check(document.documentElement.scrollWidth<=innerWidth+1,'horizontal overflow');
window.addEventListener('error',e=>errors.push(e.message));
window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
window.navigation.addEventListener('navigate', event=>{
  const url=new URL(event.destination.url);
  // An absolute "/" on a Windows file URL resolves to the drive root.
  jumps.push(url.pathname.replace(/^\/[A-Za-z]:\//,'/')+url.search+url.hash);
  event.preventDefault();
});
window.fetch=async(input,options={})=>{
  const url=new URL(input,'https://fixture.invalid');
  check(url.origin==='https://fixture.invalid'&&url.pathname.startsWith('/api/v1/auth/'),'unmocked URL');
  const action=url.pathname.split('/').pop();
  const body=options.body?JSON.parse(options.body):null;
  paths.push({action,body,signal:options.signal});
  check(action==='me'?!body:options.method==='POST','unexpected HTTP method');
  const response=handlers[action];
  if(response)return response(body);
  return action==='me'?visitor():respond({ok:true});
};
"""
CASES = {
    "login": ("?mac=02%3A00%3A00%3A00%3A00%3A22#pair", """
      handlers.me=stall;
      handlers.login=async()=>{await sleep(2500);return respond({ok:true});};
    """, """
      check(!q('#submit').disabled,'can sign in during session check');
      enter();q('#showPassword').click();check(q('#password').type==='text','show password');
      press();press();
      check(q('#submit').disabled&&q('#submit').textContent.includes('Signing in'),'immediate feedback');
      await sleep(2000);check(msg().includes('longer')&&q('#submit').disabled,'slow feedback');
      await until(()=>jumps.length,'login redirect');
      check(jumps[0]==='/?mac=02%3A00%3A00%3A00%3A00%3A22#pair','MAC + hash preserved '+jumps);
      check(count('login')===1&&paths[1].body.email===email,'no double submit');
    """),
    "already_signed_in": ("#pair", "handlers.me=()=>respond({ok:true,authed:true,mail:true});", """
      await until(()=>jumps.length,'session redirect');check(jumps[0]==='/#pair'&&paths.length===1,'paired entry');
    """),
    "paired_mac": ("?mac=02:00:00:00:00:22#pair", "handlers.me=()=>respond({ok:true,authed:true,mail:true});", """
      await until(()=>jumps.length,'session redirect with MAC');
      check(jumps[0]==='/?mac=02%3A00%3A00%3A00%3A00%3A22#pair'&&paths.length===1,'MAC and #pair retained');
    """),
    "register": ("?mode=register#pair", "", """
      await until(()=>q('#code').required,'register by deep link');
      enter();q('#name').value='Example';q('#company').value='Test';
      q('#sendCode').click();q('#sendCode').click();
      await until(()=>msg().includes('Check your inbox'),'send code');
      check(q('#sendCode').disabled&&count('send-code')===1,'cooldown');
      check(paths[1].body.locale==='en-US'&&paths[1].body.purpose==='register','verification purpose');
      q('#code').value='123456';press();await until(()=>jumps.length,'registered');
      check(jumps[0]==='/#pair'&&paths[2].body.company==='Test'&&paths[2].body.code==='123456','register data');
    """),
    "reset": ("#pair", "", """
      await until(()=>!q('#toReset').hidden,'mail supported');
      q('#toReset').click();enter();
      check(q('#password').autocomplete==='new-password'&&q('#code').required,'reset fields');
      q('#sendCode').click();await until(()=>msg().includes('Check your inbox'),'reset code');
      check(paths[1].body.purpose==='reset','reset purpose');
      q('#code').value='123456';press();await until(()=>msg().includes('was reset'),'reset feedback');
      check(!q('#password').value&&!q('#code').value&&q('#email').value===email,'reset fields cleared');
      check(q('#submit').textContent==='Sign In'&&!q('#submit').disabled,'return to login');
      q('[data-t="register"]').click();check(!q('#sendCode').disabled,'separate registration cooldown');
    """),
    "check_timeout": ("?mode=register#pair", """
      handlers.me=()=>count('me')===1?stall():visitor();
    """, """
      await sleep(8400);check(!q('#retryCheck').hidden&&q('#submit').disabled,'manual check retry');
      check(count('me')===1&&paths[0].signal.aborted,'no auto retry');
      q('#retryCheck').click();q('#retryCheck').click();
      await until(()=>q('#code').required,'retry succeeds');
      check(count('me')===2&&!q('#submit').disabled&&q('#mailNote').hidden,'single manual retry');
    """),
    "mail_switch": ("#pair", "handlers.me=()=>visitor(count('me')>1);", """
      await until(()=>!q('#footLogin').hidden,'mail status');
      check(q('#toReset').hidden&&!q('#resetContact').hidden,'fallback');
      q('[data-t="register"]').click();
      check(q('#submit').disabled&&q('.code').hidden&&!q('#mailNote').hidden,'registration gated');
      q('#retryCheck').click();await until(()=>!q('.code').hidden,'mail restored');
      check(!q('#submit').disabled&&q('#code').required,'mail restored fields');
    """),
    "demo": ("?mode=register", "handlers.me=()=>respond({authed:false,mail:false,demo:true});", """
      await until(()=>!q('#submit').disabled,'demo registration');
      check(q('.code').hidden&&!q('#code').required,'demo without mail');
    """),
    "login_timeout": ("#pair", "handlers.login=()=>count('login')===1?stall():respond({ok:true});", """
      enter();press();await sleep(16300);
      check(!q('#submit').disabled&&!q('#password').readOnly&&msg().includes('timed out'),'timeout restores input');
      check(count('login')===1&&paths[1].signal.aborted,'no automatic resubmit');
      press();await until(()=>jumps.length,'manual retry');
      check(count('login')===2&&jumps[0]==='/#pair','manual login retry');
    """),
    "send_timeout": ("?mode=register#pair", "handlers['send-code']=stall;", """
      await until(()=>!q('#sendCode').disabled,'mail ready');
      enter();q('#sendCode').click();await sleep(2100);
      check(msg().includes('Still sending')&&q('#sendCode').disabled,'slow send');
      await sleep(24000);
      check(count('send-code')===1&&msg().includes('timed out')&&!q('#sendCode').disabled,'manual code retry');
      check(!q('#submit').disabled,'entry still possible');
    """),
    "stale_session": ("#pair", """
      handlers.me=async()=>{await sleep(800);return respond({authed:true,mail:true});};
      handlers.login=()=>respond({ok:false,error:'The email or password is incorrect.'},401);
    ""","""
      enter();press();await sleep(1100);
      check(!jumps.length&&msg()==='The email or password is incorrect.','late result must not erase error or redirect');
      check(!q('#submit').disabled,'retry available');
    """),
    "offline": ("#pair", """
      handlers.me=()=>Promise.reject(new TypeError('offline'));
      handlers.login=()=>Promise.reject(new TypeError('offline'));
    ""","""
      await until(()=>!q('#mailNote').hidden,'manual retry available');
      enter();press();await sleep(100);
      check(!q('#submit').disabled&&!jumps.length&&count('login')===1,'offline no false success');
      check(msg().includes('wasn’t confirmed'),'unconfirmed request');
    """),
    "slow_register": ("?mode=register#pair", "handlers.register=stall;", """
      await until(()=>q('#code').required,'register');
      enter();q('#code').value='123456';press();await sleep(16500);
      check(count('register')===1&&msg().includes('Try signing in')&&!q('#submit').disabled,'registration timeout');
      q('[data-t="login"]').click();check(q('#code').value===''&&q('#password').value==='','switch clears fields');
    """),
    "slow_reset": ("#pair", "handlers.reset=stall;", """
      await until(()=>!q('#toReset').hidden,'reset link');
      q('#toReset').click();enter();q('#code').value='123456';press();
      await sleep(16100);
      check(count('reset')===1&&msg().includes('new password first')&&!q('#submit').disabled,'reset timeout');
    """),
}


def exercise(job):
    name, width = job
    route, setup, actions = CASES[name]
    pre = '<script>' + FIXTURE + setup + '</script>'
    post = """<script>
    document.addEventListener('DOMContentLoaded',async()=>{
      try {
        check(innerWidth===WIDTH, 'width '+innerWidth); fits();
        ACTIONS
        fits();check(!errors.length,errors.join(','));
        parent.postMessage('PASS','*');
      } catch (err){parent.postMessage('FAIL '+err.message+' '+errors.join(','),'*');}
    });</script>""".replace('WIDTH', str(width)).replace('ACTIONS', actions)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
        directory = Path(temp)
        fixture = directory / "login.html"
        fixture.write_text(PAGE.replace('<head>', '<head>'+pre).replace('</body>', post+'</body>'), encoding="utf8")
        shell = directory / "frame.html"
        shell.write_text(f"""<output>pending</output>
          <script>addEventListener('message',e=>{{document.querySelector('output').textContent=e.data;
          document.querySelector('iframe').remove()}})</script>
          <iframe style="width:{width}px;height:850px;border:none" src="{escape(fixture.as_uri()+route)}"></iframe>""",
                         encoding="utf8")
        cmd = [BROWSER, '--headless=new', '--no-first-run', '--disable-background-networking', '--disable-gpu',
               '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir='+str(directory / 'profile'),
               '--virtual-time-budget=30000', '--dump-dom', shell.as_uri()]
        proc = subprocess.run(cmd, capture_output=True, encoding='utf8', errors='replace', timeout=40)
        result = re.search(r'<output>(.*?)</output>', proc.stdout, re.S)
        return name, width, unescape(result[1]) if result else proc.stderr[-420:]


class BuyerLogin(unittest.TestCase):
    def test_build(self):
        self.assertEqual(PAGE, render())
        self.assertEqual(PAGE.count('<meta name="app-release" content="us-fast-0421">'), 1)
        self.assertNotIn('/assets/', PAGE)
        self.assertIn('href="/legal/privacy.html"', PAGE)
        self.assertIn('href="/legal/terms.html"', PAGE)

    def test_open_source_links(self):
        href = 'href="https://github.com/korllo/AlterMater-TF-X1"'
        for page in (PAGE, (PORTAL / "index.html").read_text(encoding="utf-8")):
            self.assertIn(href, page)
            self.assertEqual(page.count('href="https://github.com/'), 1)

    def test_browser(self):
        self.assertTrue(Path(BROWSER).is_file(), 'Set CHROME_BIN to a local Chromium executable')
        jobs = [(name, width) for width in (320, 390, 1280) for name in CASES]
        with ThreadPoolExecutor(max_workers=2) as pool:
            for name, width, result in pool.map(exercise, jobs):
                with self.subTest(scenario=name, width=width):
                    self.assertEqual(result, 'PASS')
                    print(name, width, result, flush=True)


if __name__ == "__main__":
    unittest.main()
