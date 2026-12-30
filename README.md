# AlterMater TF-X1

Open-source desk display for the **ESP32-S3** and a **240 × 240 ST7789** panel.
Includes firmware, a Python backend, buyer and admin web consoles, and an optional Windows agent status relay.

[中文使用与构建说明](docs/guide-zh.md) · [Test the first-run flow](docs/testing.md) · [MIT license](LICENSE) · [Third-party notices](NOTICE.md)

| 1 · Join the temporary hotspot | 2 · Scan after restart | 3 · Open settings |
| --- | --- | --- |
| ![Wi-Fi setup with example values](docs/screens/wifi-setup.png) | ![Pair using the four letters below the QR](docs/screens/pair-en.png) | ![Pairing confirmation](docs/screens/paired-en.png) |

These frames come from the firmware renderer with synthetic values. Use the password and code on your own display.

## Try the console

From the repository root with Python 3.12 and SQLite, run

```sh
python backend/server.py --host 127.0.0.1 --port 8080 --demo --no-geo
```

Open [the local console](http://127.0.0.1:8080/). Demo mode uses sample data and disables authentication. Keep it on loopback. The browser test in [docs/testing.md](docs/testing.md) uses the normal registration and pairing APIs with a temporary mail sink and a simulated display.

## Pair an enrolled display

1. Supply USB-C power. To set up a different network, hold the touch area marked by a circle on the underside for about three seconds.
2. On your phone, join the hotspot named on the display using its eight-digit password. Stay connected even if the phone reports no internet. Open [the setup page](http://192.168.4.1/) if it does not appear automatically.
3. Choose your **2.4 GHz** network or enter its name. Enter your home Wi-Fi password and select **Test and Save**. Allow up to 25 seconds for the network check.
4. Reconnect your phone to the internet. After restart, scan the QR code on the display. Register with the emailed verification code or sign in. Enter the **four letters on the display**. Older displays and transfers may use six characters.
5. Choose city, time zone and pages. Open **Device Overview**, select another page and check the display report. If the browser loses its connection, the console marks the preview as stale and retries automatically.

For an existing account binding, changing Wi-Fi keeps the device on that account. Use **Move to another account** only for a deliberate transfer. Review the confirmation before proceeding.

## Build and host

The firmware source targets **0.4.21**. This version includes a revised Wi-Fi setup flow, regenerated font and speech assets, and a console that distinguishes a delayed sync from an offline display. Factory credentials, user databases, OTA binaries and signing material are excluded.

- **Hardware** — TF-X1, ESP32-S3, 8 MB flash, 8 MB OPI PSRAM. The sketch is in [firmware/tfx1](firmware/tfx1). See [config.h](firmware/tfx1/config.h) for pin assignments.
- **Toolchain** — Arduino CLI 1.6.0, Espressif ESP32 2.0.12, ArduinoJson 6.17.2, TFT_eSPI 2.5.43. Place [User_Setup.h](firmware/User_Setup.h) in a dedicated copy of TFT_eSPI. The generated assets are included.
- **Server** — run without `--demo` for account authentication. Set `ALTERMATER_DATA` and `ALTERMATER_STATE_DIR` to private writable directories outside the checkout. Configure [email](backend/mailer.py) for registration. Use HTTPS for a live deployment. Review the sample service terms and privacy pages before hosting.
- **Self-hosting** — the sketch and relay currently refer to AlterMater’s public service. For your own installation set `BACKEND_DEFAULT` and `OTA_ORIGIN` in [config.h](firmware/tfx1/config.h), `ALTERMATER_RELEASE_ORIGIN` on the server, `PORTAL` in [the relay](tools/agent_lights.py), and `LOGIN` in [the QR generator](firmware/tools/portal_qr.py). Regenerate the QR header and rebuild. Pairing requires enrollment on the corresponding server. See [provision_device.py](deploy/provision_device.py).
- **Windows relay** — review [the Python source](tools/agent_lights.py) and [launcher](TFX1-Agent-Lights.bat) before running it. It supports local agent hooks and a browser-approved link. Run `python tools/build_agent_lights_bat.py backend/web/downloads/TFX1-Agent-Lights.bat` after creating that output directory to enable the console download.

Compile only, with the Arduino libraries installed in your configured sketchbook

```sh
arduino-cli compile --fqbn esp32:esp32:esp32s3:FlashSize=8M,PartitionScheme=default_8MB,PSRAM=opi,CDCOnBoot=cdc,USBMode=hwcdc --build-path firmware/build firmware/tfx1
```

Keep bootloader, partitions and device data separate from the application image. Do not flash an OTA application binary at offset zero. This repository does not publish updates to deployed devices.

## Display modes

![Twelve simulated TF-X1 screens with example data](docs/screens/overview.png)

Project code is released under the [MIT License](LICENSE). Font assets retain their [own licenses](NOTICE.md).
