import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { initHardware } from "./hardware.js";


// =====================================
// HTML ELEMENTS
// =====================================

const viewer = document.getElementById("viewer");
const loadingText = document.getElementById("loading");


// =====================================
// THREE.JS SCENE
// =====================================

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1e293b);

// Two cameras that share one set of orbit controls; the toggle swaps between them.
const perspCamera = new THREE.PerspectiveCamera(
    45,
    viewer.clientWidth / viewer.clientHeight,
    0.01,
    100
);
const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
let camera = perspCamera;
let orthoHalfHeight = 1;
const TAN_HALF_FOV = Math.tan(THREE.MathUtils.degToRad(perspCamera.fov / 2));

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewer.clientWidth, viewer.clientHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewer.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;


// =====================================
// LIGHTING
// =====================================

// A soft studio environment makes the very dark parts readable.
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

scene.add(new THREE.AmbientLight(0xffffff, 0.6));

const keyLight = new THREE.DirectionalLight(0xffffff, 2);
keyLight.position.set(1, 2, 1);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 0.8);
fillLight.position.set(-1, 0.5, -1);
scene.add(fillLight);


// =====================================
// PERSPECTIVE / ORTHOGRAPHIC SWITCH
// =====================================

function updateOrthoFrustum() {
    const aspect = (viewer.clientWidth / viewer.clientHeight) || 1;
    orthoCamera.left = -orthoHalfHeight * aspect;
    orthoCamera.right = orthoHalfHeight * aspect;
    orthoCamera.top = orthoHalfHeight;
    orthoCamera.bottom = -orthoHalfHeight;
    orthoCamera.updateProjectionMatrix();
}

const camPerspButton = document.getElementById("camPersp");
const camOrthoButton = document.getElementById("camOrtho");

function setCameraMode(mode) {

    const target = controls.target;
    const offset = camera.position.clone().sub(target);

    if (mode === "ortho" && camera !== orthoCamera) {
        // Same framing: the ortho view height equals the perspective view height at the target.
        orthoHalfHeight = offset.length() * TAN_HALF_FOV;
        orthoCamera.zoom = 1;
        orthoCamera.position.copy(camera.position);
        orthoCamera.quaternion.copy(camera.quaternion);
        updateOrthoFrustum();
        camera = orthoCamera;
    } else if (mode === "persp" && camera !== perspCamera) {
        const distance = (orthoHalfHeight / orthoCamera.zoom) / TAN_HALF_FOV;
        perspCamera.position.copy(target).addScaledVector(offset.normalize(), distance);
        perspCamera.quaternion.copy(orthoCamera.quaternion);
        camera = perspCamera;
    }

    controls.object = camera;
    controls.update();

    camPerspButton.classList.toggle("active", camera === perspCamera);
    camOrthoButton.classList.toggle("active", camera === orthoCamera);
}

camPerspButton.addEventListener("click", () => setCameraMode("persp"));
camOrthoButton.addEventListener("click", () => setCameraMode("ortho"));


// =====================================
// EXPAND / MINIMIZE THE VIEW
// =====================================

const dashboard = document.getElementById("dashboard");
const expandButton = document.getElementById("expandBtn");

function setExpanded(expanded) {
    dashboard.classList.toggle("expanded", expanded);
    expandButton.textContent = expanded ? "Minimize view" : "Expand view";
}

expandButton.addEventListener("click", () => {
    setExpanded(!dashboard.classList.contains("expanded"));
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setExpanded(false);
});


// =====================================
// FIT CAMERA
// =====================================

// Frames an object: orbit target at its centre, camera at a 3/4 view.
function frameObject(object, viewDir = new THREE.Vector3(0.58, 0.5, -0.69)) {

    const box = new THREE.Box3().setFromObject(object);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDimension = Math.max(size.x, size.y, size.z);

    if (!Number.isFinite(maxDimension) || maxDimension <= 0) {
        throw new Error("Invalid model dimensions.");
    }

    const distance = maxDimension * 1.6;

    const position = center.clone().addScaledVector(viewDir.clone().normalize(), distance);

    for (const cam of [perspCamera, orthoCamera]) {
        cam.position.copy(position);
        cam.near = maxDimension / 500;
        cam.far = maxDimension * 100;
    }

    controls.target.copy(center);
    perspCamera.lookAt(center);
    orthoCamera.lookAt(center);
    orthoCamera.zoom = 1;
    orthoHalfHeight = distance * TAN_HALF_FOV;
    updateOrthoFrustum();
    perspCamera.updateProjectionMatrix();
    controls.update();

    return { center, size };
}


// =====================================
// ROBOTIC ARM (GLB + joints.json)
// The pose is not user-controlled: it follows the motor encoders.
// =====================================

const armGroup = new THREE.Group();
scene.add(armGroup);

const joints = [];          // { cfg, node, axis }

function setJoint(joint, degrees) {

    const clamped = Math.min(joint.cfg.max, Math.max(joint.cfg.min, degrees));
    joint.current = clamped;

    joint.node.quaternion.setFromAxisAngle(
        joint.axis,
        THREE.MathUtils.degToRad(clamped)
    );
}

async function loadArm() {

    const config = await (await fetch("./joints.json")).json();

    const gltf = await new GLTFLoader().loadAsync(config.model);

    // Slightly less shiny than the glTF defaults so dark parts keep their detail.
    gltf.scene.traverse((object) => {
        if (object.isMesh && object.material) {
            object.material.metalness = 0.25;
            object.material.roughness = 0.55;
            object.material.envMapIntensity = 1.2;
            object.material.side = THREE.DoubleSide;
        }
    });

    armGroup.add(gltf.scene);

    for (const cfg of config.joints) {

        const node = gltf.scene.getObjectByName(cfg.node);

        if (!node) {
            console.warn("Joint node not found in model:", cfg.node);
            continue;
        }

        joints.push({
            cfg,
            node,
            axis: new THREE.Vector3(...cfg.axis).normalize()
        });
    }

    frameObject(armGroup);

    // Floor grid at the lowest point of the model.
    const box = new THREE.Box3().setFromObject(armGroup);
    const center = box.getCenter(new THREE.Vector3());
    const grid = new THREE.GridHelper(1, 20, 0x475569, 0x334155);
    grid.scale.setScalar(box.getSize(new THREE.Vector3()).length() * 1.1);
    grid.position.set(center.x, box.min.y - 0.0005, center.z);
    scene.add(grid);

    loadingText.remove();
}

loadArm().catch((error) => {
    console.error("Could not load the robotic arm:", error);
    loadingText.textContent = "Could not load the model: " + error.message;
});

// Live ESP32 boards: status, readings, PID + manual control.
// Motor 1 turns Joint 1 (yaw), motor 2 swings Joint 2.
initHardware({
    onMotorAngle(motor, angle) {
        const joint = joints.find((j) => j.cfg.id === (motor === 1 ? "yaw" : "swing"));
        if (joint) setJoint(joint, angle);
    }
});


// =====================================
// WINDOW RESIZING
// =====================================

new ResizeObserver(() => {

    const width = viewer.clientWidth;
    const height = viewer.clientHeight;

    if (width === 0 || height === 0) return;

    perspCamera.aspect = width / height;
    perspCamera.updateProjectionMatrix();
    updateOrthoFrustum();
    renderer.setSize(width, height);

}).observe(viewer);


// =====================================
// RENDER LOOP
// =====================================

renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
});

// read-only state for automated tests
window.__jointAngles = () => Object.fromEntries(joints.map((j) => [j.cfg.id, j.current]));
