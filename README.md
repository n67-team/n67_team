# N67 Team | 2-DOF Robotic Arm viewer

Interactive Three.js viewer for the N67 arm. Two joint sliders, orbit controls, and per-link STEP downloads.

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
| `cad/arm.glb` | Web model (meters). Node tree: `Base`, `Joint1_Yaw > Turret ... > Joint2_Swing > Arm` |
| `cad/steps/1_base.step`, `2_turret.step`, `3_arm.step` | One STEP per link, in assembled (zero-pose) position |

## Joints (zero pose, millimetres, Y up)
| Joint | Moves | Axis | Pivot | Limits in `joints.json` |
|---|---|---|---|---|
| Joint 1, turret yaw | Turret (and everything on it, including the arm) | +Y | (-157.5, 0, 0) | -180 to 180 |
| Joint 2, arm swing | Pole ("Arm") | +Z | (-150.12, 177.6, -88.5) | -90 to 90 |

The limits are placeholders. Set them to your real mechanical range.

## Updating the model
Re-export the assembly from Fusion as STEP and regenerate `cad/arm.glb`. STEP cannot store Fusion joints, which is why the joints live in `joints.json` and in the GLB node tree.
