
import * as THREE from "three";

import { OrbitControls } from
    "three/addons/controls/OrbitControls.js";


// =====================================
// HTML ELEMENTS
// =====================================

const viewer = document.getElementById("viewer");

const fileInput = document.getElementById("stepFile");

const statusText = document.getElementById("status");


// =====================================
// THREE.JS SCENE
// =====================================

const scene = new THREE.Scene();

scene.background = new THREE.Color(0x1e293b);


const camera = new THREE.PerspectiveCamera(
    45,
    viewer.clientWidth / viewer.clientHeight,
    0.1,
    100000
);

camera.position.set(100, 100, 100);


const renderer = new THREE.WebGLRenderer({
    antialias: true
});

renderer.setPixelRatio(
    Math.min(window.devicePixelRatio, 2)
);

renderer.setSize(
    viewer.clientWidth,
    viewer.clientHeight
);

renderer.outputColorSpace = THREE.SRGBColorSpace;

viewer.appendChild(renderer.domElement);


// =====================================
// CAMERA CONTROLS
// =====================================

const controls = new OrbitControls(
    camera,
    renderer.domElement
);

controls.enableDamping = true;

controls.dampingFactor = 0.05;

controls.enableZoom = true;

controls.enablePan = true;

controls.target.set(0, 0, 0);


// =====================================
// LIGHTING
// =====================================

const ambientLight = new THREE.AmbientLight(
    0xffffff,
    1.5
);

scene.add(ambientLight);


const directionalLight = new THREE.DirectionalLight(
    0xffffff,
    2
);

directionalLight.position.set(100, 200, 100);

scene.add(directionalLight);


const secondLight = new THREE.DirectionalLight(
    0xffffff,
    0.8
);

secondLight.position.set(-100, -50, -100);

scene.add(secondLight);


// =====================================
// STEP IMPORTER
// =====================================

let currentModel = null;

let loading = false;

const occtPromise = window.occtimportjs({
    locateFile: (path) => {
        return "https://cdn.jsdelivr.net/npm/occt-import-js/dist/" + path;
    }
});


// =====================================
// REMOVE PREVIOUS MODEL
// =====================================

function removeCurrentModel() {

    if (!currentModel) return;

    scene.remove(currentModel);

    currentModel.traverse((object) => {

        if (object.geometry) {
            object.geometry.dispose();
        }

        if (object.material) {

            if (Array.isArray(object.material)) {

                object.material.forEach(
                    material => material.dispose()
                );

            } else {

                object.material.dispose();

            }
        }

    });

    currentModel = null;

}


// =====================================
// CENTER AND FIT MODEL
// =====================================

function fitCameraToModel(model) {

    const box = new THREE.Box3().setFromObject(model);

    const center = box.getCenter(
        new THREE.Vector3()
    );

    const size = box.getSize(
        new THREE.Vector3()
    );

    // Center model at origin

    model.position.sub(center);

    const maxDimension = Math.max(
        size.x,
        size.y,
        size.z
    );

    if (!Number.isFinite(maxDimension) || maxDimension <= 0) {
        throw new Error("Invalid model dimensions.");
    }

    const distance = maxDimension * 1.8;

    // Position camera

    camera.position.set(
        distance,
        distance,
        distance
    );

    // Update clipping planes

    camera.near = Math.max(
        maxDimension / 1000,
        0.001
    );

    camera.far = maxDimension * 100;

    camera.updateProjectionMatrix();

    // Reset camera target

    controls.target.set(0, 0, 0);

    controls.update();

}


// =====================================
// CONVERT STEP MESHES
// =====================================

function createModel(result) {

    const group = new THREE.Group();

    for (const part of result.meshes) {

        const geometry = new THREE.BufferGeometry();

        // Vertex positions

        geometry.setAttribute(
            "position",
            new THREE.Float32BufferAttribute(
                part.attributes.position.array,
                3
            )
        );

        // Vertex normals

        if (part.attributes.normal) {

            geometry.setAttribute(
                "normal",
                new THREE.Float32BufferAttribute(
                    part.attributes.normal.array,
                    3
                )
            );

        } else {

            geometry.computeVertexNormals();

        }

        // Triangle indices

        geometry.setIndex(
            new THREE.BufferAttribute(
                new Uint32Array(part.index.array),
                1
            )
        );

        // Material color

        const color = part.color || [
            0.65,
            0.72,
            0.85
        ];

        const material = new THREE.MeshStandardMaterial({

            color: new THREE.Color(
                color[0],
                color[1],
                color[2]
            ),

            metalness: 0.35,

            roughness: 0.55,

            side: THREE.DoubleSide

        });

        const mesh = new THREE.Mesh(
            geometry,
            material
        );

        group.add(mesh);

    }

    if (group.children.length === 0) {
        throw new Error("No geometry found in STEP file.");
    }

    return group;

}


// =====================================
// LOAD STEP FILE
// =====================================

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

        statusText.textContent = "Initializing STEP reader...";

        const occt = await occtPromise;

        statusText.textContent = "Reading " + file.name + "...";

        const buffer = await file.arrayBuffer();

        const result = occt.ReadStepFile(
            new Uint8Array(buffer),
            null
        );

        if (!result.success) {

            throw new Error("Could not read this STEP file.");

        }

        statusText.textContent = "Building 3D model...";

        const newModel = createModel(result);

        // Only remove the old model after successful conversion

        removeCurrentModel();

        currentModel = newModel;

        scene.add(currentModel);

        fitCameraToModel(currentModel);

        statusText.textContent =
            "Successfully loaded: " + file.name;

    } catch (error) {

        console.error("STEP loading error:", error);

        statusText.textContent =
            "Error: " + error.message;

    } finally {

        loading = false;

        fileInput.disabled = false;

        // Allow selecting the same file again

        fileInput.value = "";

    }

});


// =====================================
// WINDOW RESIZING
// =====================================

const resizeObserver = new ResizeObserver(() => {

    const width = viewer.clientWidth;

    const height = viewer.clientHeight;

    if (width === 0 || height === 0) return;

    camera.aspect = width / height;

    camera.updateProjectionMatrix();

    renderer.setSize(width, height);

});

resizeObserver.observe(viewer);


// =====================================
// ANIMATION LOOP
// =====================================

function animate() {

    requestAnimationFrame(animate);

    controls.update();

    renderer.render(scene, camera);

}

animate();
