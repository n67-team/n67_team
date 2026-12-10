# N67 Team | 2-DOF Robotic Arm viewer

## Layout
The arm is on the left (minimized by default), the Master MCU gyroscope readings top right, and the Slave MCU readings (JGA motor 1 and motor 2 encoders) bottom right. **Perspective / Orthographic** switches the camera, and **Expand view** (Esc to minimize) gives the arm the full page width with the MCU cards below it.

Live Three.js model of the N67 arm. The model follows the real encoders; the only inputs on the page are the PID gains, target angles and jog/STOP buttons for the two motors (plus a passcode box). Per-link STEP files are available to download.

## Publish on GitHub Pages
1. Put the contents of this folder in the root of your repository (replace the old files; delete the old stray file named `models`).
2. Repository **Settings > Pages > Build and deployment**: Source = *Deploy from a branch*, Branch = `main`, folder = `/ (root)`.
3. Open `https://<user>.github.io/<repo>/`.

To test locally, serve the folder (ES modules do not work from `file://`):

    python3 -m http.server 8000

then open http://localhost:8000.

## Files
| Path | What it is |
|---|---|
| `index.html`, `style.css`, `script.js` | The page |
| `joints.json` | Joint definitions: axis, pivot, limits, default angle. **Edit limits here.** |
| `config.js` | Cloud broker address and your private topic prefix (must match the ESP32 `config.h`) |
| `hardware.js` | Live link to the two ESP32 boards (status badges, readouts, PID and manual control) |
| `cad/arm.glb` | Web model (meters). Node tree: `Base`, `Joint1_Yaw > Turret ... > Joint2_Swing > Arm` |
| `cad/steps/1_base.step`, `2_turret.step`, `3_arm.step` | One STEP per link, in assembled (zero-pose) position |

## Joints (zero pose, millimetres, Y up)
| Joint | Moves | Axis | Pivot | Limits in `joints.json` |
|---|---|---|---|---|
| Joint 1, turret yaw | Everything from the blue turret housing upward (tube, motor, arm). The hexagonal ring below it, its limit switches and the tower stay static | +Y | (-157.5, 0, 0) | -180 to 180 |
| Joint 2, arm swing | Pole ("Arm") | +Z | (-150.12, 177.6, -88.5) | -90 to 90 |

The limits are placeholders. Set them to your real mechanical range.

## Updating the model
Re-export the assembly from Fusion as STEP and regenerate `cad/arm.glb`. STEP cannot store Fusion joints, which is why the joints live in `joints.json` and in the GLB node tree.

## Live ESP32 link
The page subscribes to a public MQTT broker (HiveMQ) over secure WebSocket. Each ESP32 joins your WiFi and publishes there, so the Hardware panel shows, per board:
- **Connected to WiFi** (green): board is online and sending data
- **Online, no data** (amber): board is online but silent for more than 3 s
- **Offline** (red): the broker published the board's "last will" (board lost WiFi or power; takes about 15 s)
- **Never seen** (grey): the board has never reported on this topic prefix

## Controlling the motors
The arm in the 3D view mirrors the encoder angles (motor 1 = Joint 1, motor 2 = Joint 2); there are no sliders. Per motor you can set **Kp / Ki / Kd** (Apply), a **target angle** (Go), and jog with **- / +**. **STOP** switches both motors off. Controls stay locked until the slave is online and you type the control passcode (it is the `CTRL_PASSCODE` in the slave's private `config.h`; never put it in this repository). Every command is signed with it (HMAC-SHA256), so the board ignores anything without it. Set `GEAR_RATIO_1` and `GEAR_RATIO_2` in the slave firmware first.

**Privacy:** the broker is public. Your random `topicPrefix` in `config.js` is the only thing keeping others out, and anyone who finds it can read (or fake) your readings. Fine for a demo; the passcode-signed commands stop strangers from moving the motors, but keep a hardware power switch within reach. A private broker with a password is the upgrade path.
