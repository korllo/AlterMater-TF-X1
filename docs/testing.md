# Reproduce the first-run tests

Run from the root of a clean checkout. The fixture binds to loopback, replaces outgoing verification email with an in-memory inbox and registers a synthetic display. No connected board or production account is required. Use a disposable working directory with the normal database environment variables unset.

## Browser and backend

Use Python 3.12, Node.js 22 or later, Chrome, and a C++17 compiler. The browser scripts accept a local Playwright package through `PW_PATH`. A Chrome binary for the Python suites can be selected through `CHROME_BIN`.

```sh
npm install --no-save --package-lock=false esbuild@0.25.12 playwright
npx playwright install chromium
python -B deploy/build_us_fast.py --check
python -B -m unittest discover -s tools -v
python -B -m unittest discover -s tests -v
python -B tests/onboarding/setup.py
node tests/onboarding/wifi.cjs
node tests/onboarding/flow.cjs
python -B tests/onboarding/soak.py
```

Set `CXX` to the full executable path of a C++17 compiler such as Zig before running `setup.py`. The Wi-Fi test compiles the actual firmware page builder against a fake web server. Its loopback HTTP fixture simulates the scan, association result and restart. It cannot test the phone’s captive-network assistant, radio performance, DHCP or an actual wrong WPA password.

The account test performs registration, corrects an incorrect email code, rejects a wrong pairing code, binds using four letters, visits three setup steps and changes pages. It disconnects the browser, advances the device contact age, saves a page while disconnected, restores sync, delays page writes and issues three rapid requests. Screenshots and a timing trace are saved under `checks/`.

The 155-tick soak deliberately omits 100 consecutive one-second sync opportunities. It checks the progression from online to delayed to offline and back, including a calendar selection saved during the gap. Only the local test service sees these requests.

## Firmware checks

Set `ARDUINOJSON` to the absolute path of ArduinoJson’s `src` directory. Keep ArduinoJson and TFT_eSPI side by side. Run these commands inside `firmware/` with `CXX` set as above.

```sh
python -m pip install Pillow==13.0.0 qrcode==8.3.1 zxing-cpp==3.2.2
python -B -m unittest discover -s tests -v
python -B tools/portal_qr.py --check
python -B tools/screen_preview/export.py --tft /path/to/libraries/TFT_eSPI --out checks/screens
python -B tests/verify_qr.py
```

The QR test decodes seven frames at 240, 180 and 120 pixels. A separate native test exercises station retry, DHCP renewal, offline detection and timer rollover. For example, with Zig installed, run `zig c++ -std=c++17 -UNDEBUG tests/connectivity_test.cpp -o connectivity_test` and execute the result.

## Before shipping hardware

On a spare board, repeat the flow on a real 2.4 GHz network. Include a wrong password, a phone switching between Wi-Fi and mobile data, a router restart, a long outage and a cold boot. Check that a camera can read the physical panel, setup tones are audible at appropriate volume, and touch still works while the server is slow. Use the device’s own page report and a visual inspection to check delivery. A server acknowledgement alone cannot verify that pixels changed.
