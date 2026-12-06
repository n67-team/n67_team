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
const fileInput = document.getElementById("stepFile");
const statusText = document.getElementById("status");
const backButton = document.getElementById("backToArm");
const jointsBox = document.getElementById("joints");
const resetButton = document.getElementById("resetPose");
const demoBox = document.getElementById("demo");

const DEFAULT_STATUS =
    "Optional: view any STEP file from your computer (nothing is uploaded).";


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
// FIT CAMERA + PERSPECTIVE / ORTHOGRAPHIC SWITCH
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
// =====================================

const armGroup = new THREE.Group();
scene.add(armGroup);

const joints = [];          // { cfg, node, axis, slider, output, value }
let demoStart = 0;

function setJoint(joint, degrees) {

    const clamped = Math.min(joint.cfg.max, Math.max(joint.cfg.min, degrees));

    joint.value = clamped;
    joint.node.quaternion.setFromAxisAngle(
        joint.axis,
        THREE.MathUtils.degToRad(clamped)
    );
    joint.slider.value = clamped;
    joint.output.textContent = Math.round(clamped) + "°";
}

function buildSliders() {

    jointsBox.innerHTML = "";

    for (const joint of joints) {

        const row = document.createElement("div");
        row.className = "joint-row";

        const label = document.createElement("label");
        label.textContent = joint.cfg.label;
        label.htmlFor = "slider-" + joint.cfg.id;

        const slider = document.createElement("input");
        slider.type = "range";
        slider.id = "slider-" + joint.cfg.id;
        slider.min = joint.cfg.min;
        slider.max = joint.cfg.max;
        slider.step = 1;

        const output = document.createElement("output");

        slider.addEventListener("input", () => {
            demoBox.checked = false;
            setJoint(joint, Number(slider.value));
        });

        row.append(label, slider, output);
        jointsBox.appendChild(row);

        joint.slider = slider;
        joint.output = output;

        setJoint(joint, joint.cfg.default ?? 0);
    }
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
            axis: new THREE.Vector3(...cfg.axis).normalize(),
            value: 0
        });
    }

    buildSliders();
    frameObject(armGroup);

    // Floor grid at the lowest point of the model.
    const box = new THREE.Box3().setFromObject(armGroup);
    const grid = new THREE.GridHelper(1, 20, 0x475569, 0x334155);
    grid.scale.setScalar(box.getSize(new THREE.Vector3()).length() * 1.1);
    grid.position.set(
        box.getCenter(new THREE.Vector3()).x,
        box.min.y - 0.0005,
        box.getCenter(new THREE.Vector3()).z
    );
    scene.add(grid);

    loadingText.remove();
}

resetButton.addEventListener("click", () => {
    demoBox.checked = false;
    joints.forEach((joint) => setJoint(joint, joint.cfg.default ?? 0));
});

demoBox.addEventListener("change", () => {
    demoStart = performance.now();
});

// Gentle sweep through each joint's range while "Auto demo" is on.
function runDemo(now) {

    const t = (now - demoStart) / 1000;

    joints.forEach((joint, i) => {
        const mid = (joint.cfg.max + joint.cfg.min) / 2;
        const amp = (joint.cfg.max - joint.cfg.min) / 2;
        setJoint(joint, mid + amp * Math.sin(t * (0.6 + 0.35 * i)));
    });
}

loadArm().catch((error) => {
    console.error("Could not load the robotic arm:", error);
    loadingText.textContent = "Could not load the model: " + error.message;
});

// Live ESP32 boards (status badges + optional encoder-driven Joint 1)
initHardware({
    // motor 1 turns Joint 1 (yaw), motor 2 swings Joint 2
    onMotorAngle(motor, angle) {
        const joint = joints.find((j) => j.cfg.id === (motor === 1 ? "yaw" : "swing"));
        if (!joint) return;
        demoBox.checked = false;
        setJoint(joint, angle);
    }
});


// =====================================
// OPTIONAL: INSPECT ANOTHER STEP FILE
// =====================================

let currentModel = null;
let loading = false;

const occtPromise = window.occtimportjs
    ? window.occtimportjs({
        locateFile: (path) =>
            "https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/" + path
    })
    : null;

function removeCurrentModel() {

    if (!currentModel) return;

    scene.remove(currentModel);

    currentModel.traverse((object) => {
        if (object.geometry) object.geometry.dispose();
        if (object.material) {
            [].concat(object.material).forEach((material) => material.dispose());
        }
    });

    currentModel = null;
}

function createModel(result) {

    const group = new THREE.Group();

    for (const part of result.meshes) {

        const geometry = new THREE.BufferGeometry();

        geometry.setAttribute(
            "position",
            new THREE.Float32BufferAttribute(part.attributes.position.array, 3)
        );

        if (part.attributes.normal) {
            geometry.setAttribute(
                "normal",
                new THREE.Float32BufferAttribute(part.attributes.normal.array, 3)
            );
        } else {
            geometry.computeVertexNormals();
        }

        geometry.setIndex(
            new THREE.BufferAttribute(new Uint32Array(part.index.array), 1)
        );

        const color = part.color || [0.65, 0.72, 0.85];

        const material = new THREE.MeshStandardMaterial({
            color: new THREE.Color(color[0], color[1], color[2]),
            metalness: 0.35,
            roughness: 0.55,
            side: THREE.DoubleSide
        });

        group.add(new THREE.Mesh(geometry, material));
    }

    if (group.children.length === 0) {
        throw new Error("No geometry found in STEP file.");
    }

    return group;
}

function showArm(visible) {
    armGroup.visible = visible;
    document.getElementById("jointPanel").hidden = !visible;
    backButton.hidden = visible;
}

fileInput.addEventListener("change", async (event) => {

    const file = event.target.files[0];

    if (!file || loading) return;

    if (!/\.(step|stp)$/i.test(file.name)) {
        statusText.textContent = "Please select a STEP or STP file.";
        return;
    }

    loading = true;
    fileInput.disabled = true;

    try {

        if (!occtPromise) throw new Error("The STEP reader could not be loaded.");

        statusText.textContent = "Initializing STEP reader...";
        const occt = await occtPromise;

        statusText.textContent = "Reading " + file.name + "...";
        const buffer = await file.arrayBuffer();
        const result = occt.ReadStepFile(new Uint8Array(buffer), null);

        if (!result.success) throw new Error("Could not read this STEP file.");

        statusText.textContent = "Building 3D model...";
        const newModel = createModel(result);

        removeCurrentModel();
        currentModel = newModel;
        scene.add(currentModel);

        showArm(false);
        demoBox.checked = false;
        frameObject(currentModel);

        statusText.textContent = "Successfully loaded: " + file.name;

    } catch (error) {

        console.error("STEP loading error:", error);
        statusText.textContent = "Error: " + error.message;

    } finally {

        loading = false;
        fileInput.disabled = false;
        fileInput.value = "";
    }
});

backButton.addEventListener("click", () => {
    removeCurrentModel();
    showArm(true);
    frameObject(armGroup);
    statusText.textContent = DEFAULT_STATUS;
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

renderer.setAnimationLoop((now) => {
    if (demoBox.checked && joints.length) runDemo(now);
    controls.update();
    renderer.render(scene, camera);
});
