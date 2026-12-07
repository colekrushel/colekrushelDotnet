import * as THREE from 'three';
import fragmentShader from './shaders/highlightNearMouseFragment.glsl?raw';
import vertexShader from './shaders/highlightNearMouseVertex.glsl?raw';
import { update } from 'three/examples/jsm/libs/tween.module.js';

document.addEventListener("DOMContentLoaded", init);
document.addEventListener("keydown", handleKeyDown);
document.addEventListener("mousedown", handleClick);

//global rendering objects

var scene, camera, renderer, fractal;

const clock = new THREE.Timer();

//square base pyramid definition
const H = Math.SQRT2;            // height chosen so all 8 edges have length 2
const A = new THREE.Vector3(-1, -H / 2, -1);
const B = new THREE.Vector3( 1, -H / 2, -1);
const C = new THREE.Vector3( 1, -H / 2,  1);
const D = new THREE.Vector3(-1, -H / 2,  1);
const P = new THREE.Vector3( 0,  H / 2,  0);   // apex
const PYRAMID_VERTS = [A, B, C, D, P];

//face views; used for rotating between sides of the fractal
const FACES = {
    front: [D, C, P],   // +z
    right: [C, B, P],   // +x
    back:  [B, A, P],   // -z
    left:  [A, D, P],   // -x
};

var currentFace = FACES.front;
var prevFaces = []; //for backtracing to prev faces
var currentDepth = 0; 
var prevDepth = 0;
var currentOrientation = "base";

var activeFaceTris = []; //array to hold meshes for the active 'face tris'; triangles filling in the hole in the 3 sub-pyramids
//used for interactivity mimicking the behavior of the 2d canvas scene.

var fractalMeshes = []; //array to hold the fractal mesh to render at fractalMeshes[depth]

//for camera animating
const camAnimation = {active: false, t: 0, duration: 0.8, from: null, to: null}
var camState = null; //{target, quaternion, distance}
const m = new THREE.Matrix4(); //for getting cam state

const defaultFaceTriColor = new THREE.Color(0x2f2f2f);
const filledFaceTriColor = new THREE.Color(0xafafaf);

//globals for tri hover fx
let activeFaceTri = {
    mesh: null,
    distAlongNormal: null,
    enabled: false
};

let prevActiveFaceTri = {
    mesh: null,
    distAlongNormal: null,
    enabled: false
};

//uniforms for shaders
const uniforms = {
    uMouse: {value: new THREE.Vector2(0.5, 0.5)},
    uResolution: {value: new THREE.Vector2(window.innerWidth, window.innerHeight)},
    uBaseColor: {value: new THREE.Color(0x4f4f4f)},
    uColorNear: {value: new THREE.Color(0x4d4dff)},
    uRadius: {value: 0.2},        //fraction of screen height
    uDepthPower: {value: 1.0},     //higher = deeper pyramids lose the highlight faster
    //set by updateDepthUniforms() whenever the camera face changes
    uFaceNormal: {value: new THREE.Vector3()},
    uFacePlane: {value: 0},
    uDepthSpan: {value: 1}
};

//shaders
const cursorHighlightMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms, //default vertex shader
    vertexShader,
    fragmentShader
});

const raycaster = new THREE.Raycaster();
var mouseInScene = new THREE.Vector2();

//events
window.addEventListener('pointermove', (e) => {
    uniforms.uMouse.value.set(
        e.clientX / window.innerWidth,
        1.0 - e.clientY / window.innerHeight
    );
    //convert mouse coord to normalized device coords (-1 to +1)
    mouseInScene.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouseInScene.y = -(e.clientY / window.innerHeight) * 2 + 1;
    //check if cursor was moved to hover over any of the 'active face tris'
    checkIntersect();
});


// FOR DEBUGGING
function handleKeyDown(e){
    switch(e.code){
        case "KeyD":
            if(currentFace == FACES.front){
                setFace(FACES.right);
            } else if (currentFace == FACES.right){
                setFace(FACES.back);
            } else if(currentFace == FACES.back){
                setFace(FACES.left);
            } else if(currentFace == FACES.left){
                setFace(FACES.front);
            } else {
                setFace(FACES.front);
            }
            
        break;
        case "KeyA":
            if(currentFace == FACES.front){
                setFace(FACES.left);
            } else if (currentFace == FACES.left){
                setFace(FACES.back);
            } else if(currentFace == FACES.back){
                setFace(FACES.right);
            } else if(currentFace == FACES.right){
                setFace(FACES.front);
            } else {
                setFace(FACES.front);
            }
            
        break;
    }
}

function handleClick(){
    if(activeFaceTri.mesh != null){
        //we want to pan the camera to the subsection of the pyramid that the user clicks on (corresponding to the active tri mesh).
        //read userdata of clicked mesh

        //dont handle clicks while camera is animating
        if(camAnimation.active == true) return;

        //check if we want to transition or display a menu instead;
        if(!!document.querySelector(".showContent").querySelector('[data-transitiontarget]')){
            console.log("current trigroup has a transitiontarget child.");
        }

        //create the top face; other 2 faces can be obtained by moving this one.
        let topFace = [];
        let nextFace = [];
        //move bottom two corners of face along vertex from corner to apex
        topFace[0] = currentFace[0].clone().lerp(currentFace[2], 0.5);
        topFace[1] = currentFace[1].clone().lerp(currentFace[2], 0.5);
        //apex vector
        topFace[2] = currentFace[2].clone();

        //first check if we are going backwards, by checking if the depth does not match the currentdepth.
        //the orientation also has to match the current orientation.
        if(activeFaceTri.mesh.userData.depth != currentDepth && currentDepth != 0){
            currentOrientation = activeFaceTri.mesh.userData.orientation;
            console.log("USE PREV FACE");
            //going backwards
            prevDepth = currentDepth;
            currentDepth--;
            //consume prev face
            nextFace = prevFaces.pop();
            setFace(nextFace);
            scene.remove(fractalMeshes[prevDepth]);
            scene.add(fractalMeshes[currentDepth]);
            return;
        }
        else if(activeFaceTri.mesh.userData.orientation == "top"){
            //use top face
            nextFace = topFace;
        } else if(activeFaceTri.mesh.userData.orientation == "right"){
            //create right face
            let moveVec = new THREE.Vector3;
            moveVec = topFace[1].clone().sub(topFace[2]);
            //bottom left
            nextFace[0] = topFace[0].clone().addScaledVector((moveVec), 1);
            //bottom right
            nextFace[1] = topFace[1].clone().addScaledVector((moveVec), 1);
            //top
            nextFace[2] = topFace[2].clone().addScaledVector((moveVec), 1);

        } else {
            //left face
            let moveVec = new THREE.Vector3;
            moveVec = topFace[0].clone().sub(topFace[2]);
            
            //bottom left
            nextFace[0] = topFace[0].clone().addScaledVector((moveVec), 1);
            //bottom right
            nextFace[1] = topFace[1].clone().addScaledVector((moveVec), 1);
            //top
            nextFace[2] = topFace[2].clone().addScaledVector((moveVec), 1);

            console.log(nextFace);
        }

        resetFaceTri(activeFaceTri);
        //set face
        currentOrientation = activeFaceTri.mesh.userData.orientation;
        prevFaces.push(currentFace);
        prevDepth = currentDepth;
        currentDepth++;
        scene.remove(fractalMeshes[prevDepth]);
        scene.add(fractalMeshes[currentDepth]);
        setFace(nextFace);
    }
}

function checkIntersect(){
    //
    //dont handle clicks while camera is animating
    if(camAnimation.active == true) return;

    raycaster.setFromCamera(mouseInScene, camera);

    //check intersection with the active face tris (only one could ever succeed at a time)
    for(const activeTri of activeFaceTris){
        const intersects = raycaster.intersectObject(activeTri, false);
        if(intersects.length > 0){
            //player hovering over one of the tris; set it to the current active tri and remove the previous one (if necessary)
            //if current tri is same as active tri then ignore
            if(activeTri == activeFaceTri.mesh) continue;
            document.body.style.cursor = 'pointer';
            if(activeFaceTri.mesh != null) {
                //console.log("set prev tri");
                resetFaceTri(prevActiveFaceTri);
                prevActiveFaceTri.mesh = activeFaceTri.mesh;
            } 
            resetFaceTri(activeFaceTri);
            activeFaceTri.mesh = activeTri;
        } else if(activeTri == activeFaceTri.mesh && activeFaceTri.enabled){
            // if no intersects while there is an active tri, then the player stopped hovering the tri.
            document.body.style.cursor = 'default';
            resetFaceTri(prevActiveFaceTri);
            prevActiveFaceTri.mesh = activeFaceTri.mesh;
            disableFaceTri(activeFaceTri);
        }
    }
}

function resetFaceTri(ft){
     if(ft.mesh != null)ft.mesh.material.color.set(defaultFaceTriColor);
    ft.distAlongNormal = 0;
    ft.enabled = true;
}

function disableFaceTri(ft){
    ft.distAlongNormal = 0;
    ft.enabled = false;
    ft.mesh = null;
}

//returns {position, target, up} for a camera looking at a face
function faceView(face, margin = 1.1){
    //calc normal vector of face
    const [v0, v1, apex] = face;
    const baseMid = v0.clone().add(v1).multiplyScalar(0.5);
    const up = apex.clone().sub(baseMid);
    const height = up.length();
    up.normalize();
    const width = v0.distanceTo(v1);
    const normal = v1.clone().sub(v0).cross(apex.clone().sub(v0)).normalize();

    //camera target should be the center of the triangle's bounding box
    const target = baseMid.clone().addScaledVector(up, height / 2); 

    //FOV math (how far back to place the camera along the normal)
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const dist = Math.max(
        (height / 2) / tanHalf,
        (width / 2) / (tanHalf * camera.aspect)
    ) * margin;

    return {position: target.clone().addScaledVector(normal, dist), target, up, normal};
}

//camera animations

//translate the current view into a camera state
function viewToState(view){
    m.lookAt(view.position, view.target, view.up);
    return {
        target: view.target.clone(),
        quaternion: new THREE.Quaternion().setFromRotationMatrix(m),
        dist: view.position.distanceTo(view.target),
    };
}

function applyState(state){
    camera.quaternion.copy(state.quaternion);
    //camera is looking at local -Z, so camera pos is target + localZ * distance
    camera.position.set(0, 0, 1).applyQuaternion(state.quaternion).multiplyScalar(state.dist).add(state.target);
}

function startCameraTransition(view, duration = 0.8){
    //animate from current camera pos to view
    const to = viewToState(view);
    if(!camState){
        //first call
        camState = to;
        applyState(camState);
        return;
    }
    //set params
    camAnimation.from = {target: camState.target.clone(), quaternion: camState.quaternion.clone(), dist: camState.dist};
    camAnimation.to = to;
    camAnimation.t = 0;
    camAnimation.duration = duration;
    camAnimation.active = true;
}

//ease in/out function used for cam animation
const easeInOutCubic = (t) => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3) / 2;

function updateCameraTransition(delta){
    if(!camAnimation.active) return;
    //never go past 1 in the time value
    camAnimation.t = Math.min(camAnimation.t + delta / camAnimation.duration, 1);
    //smoothing value
    var k = easeInOutCubic(camAnimation.t);
    var {from, to} = camAnimation;
    //update camera state
    camState.target.lerpVectors(from.target, to.target, k);
    camState.quaternion.slerpQuaternions(from.quaternion, to.quaternion, k);
    camState.dist = THREE.MathUtils.lerp(from.dist, to.dist, k);
    applyState(camState);
    if(camAnimation.t >= 1) camAnimation.active = false;
}

//update shader with the normal and plane of the side of the fractal facing the camera
//assuming mesh isnt rotated
function updateDepthUniforms(view){
    const plane = view.target.dot(view.normal); //target lies in face's plane
    let span = 0;
    for(const v of PYRAMID_VERTS){
        span = Math.max(span, plane - v.dot(view.normal));
    }
    uniforms.uFaceNormal.value.copy(view.normal);
    uniforms.uFacePlane.value = plane;
    uniforms.uDepthSpan.value = span;
}

//point the camera at a face; call this (not applyView) when the face or aspect changes
function setFace(face){
    currentFace = face;
    const view = faceView(face);
    //applyView(view);
    startCameraTransition(view);
    updateDepthUniforms(view);
    //also create new highlight tris; only remove old ones when going up a level.
    if(prevDepth > currentDepth){
        clearHighlightTris();
    }
    createHighlightTris(face);
}

// function applyView(view) {
//     camera.up.copy(view.up);
//     camera.position.copy(view.position);
//     camera.lookAt(view.target);
// }

function createPyramidGeometry(){
    const tris = [
        A, B, C,   A, C, D,   // base (faces down)
        D, C, P,              // +z side
        C, B, P,              // +x side
        B, A, P,              // -z side
        A, D, P,              // -x side
    ];
    const positions = new Float32Array(tris.length * 3);
    tris.forEach((v, i) => v.toArray(positions, i * 3));

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.computeVertexNormals(); //non indexed = flat per face normals
    return geo;
}

//each child is parent scaled by 0.5 about one of the parent's vertices
//childPos = parentPos + vertex * parentScale * 0.5
function createFractalPositions(depth){
    //fractal loop; for each depth, turn each vertex into a set of 5 more (for the pyramid recursion)
    let nodes = [{ pos: new THREE.Vector3(), scale: 1}];
    for(let d = 0; d < depth; d++){
        const next = [];
        for(const n of nodes){
            for(const v of PYRAMID_VERTS){
                next.push({
                    pos: n.pos.clone().addScaledVector(v, n.scale * 0.5),
                    scale: n.scale * 0.5,
                });
            }
        }
        nodes = next;
    }
    return nodes;
}

function clearHighlightTris(){
    //clear the last 3 tris on active tris, because new ones get pushed to the end
    console.log("SPLICE");
    for(let i=0;i<3;i++){
        let mesh = activeFaceTris.pop();
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        mesh = undefined;
    }
}

function createHighlightTris(face){
    //create a triangle plane to 'fill' the empty space in the center of the 3 sub-pyramids facing the camera.

    //we want 3 faces
    let miniTris = [];
    //top
    let topTri = [];
    let verts = new Float32Array(9);
    //move bottom two corners of face along vertex from corner to apex
    //(relative to this face's own apex, not the global P, so it works for any sub-face)
    topTri[0] = face[0].clone().lerp(face[2], 0.75);
    topTri[0].toArray(verts, 0);
    topTri[1] = face[1].clone().lerp(face[2], 0.75);
    topTri[1].toArray(verts, 3);
    //bottom point: halfway between the face's apex and the midpoint of its base
    const baseMid = face[0].clone().add(face[1]).multiplyScalar(0.5);
    topTri[2] = face[2].clone().lerp(baseMid, 0.5);
    //topTri[2] = face[2].clone().add(new THREE.Vector3(0, -H/2, 1));
    topTri[2].toArray(verts, 6);
    miniTris.push(verts);
    //bottom right tri
    //move 
    let verts2 = new Float32Array(9);
    //bottom left
    let moveVec = new THREE.Vector3;
    moveVec = topTri[2].clone().sub(topTri[0]);
    //bottom left
    topTri[0].clone().addScaledVector((moveVec), 2).toArray(verts2, 0);
    //bottom right
    topTri[1].clone().addScaledVector((moveVec), 2).toArray(verts2, 3);
    //top
    topTri[2].clone().addScaledVector((moveVec), 2).toArray(verts2, 6);
    miniTris.push(verts2);

    //bottom left tri
    let verts3 = new Float32Array(9);
    //create by moving a copy of the top tri along vertices
    moveVec = new THREE.Vector3;
    moveVec = topTri[2].clone().sub(topTri[1]);
    //bottom left
    topTri[0].clone().addScaledVector((moveVec), 2).toArray(verts3, 0);
    //bottom right
    topTri[1].clone().addScaledVector((moveVec), 2).toArray(verts3, 3);
    //top
    topTri[2].clone().addScaledVector((moveVec), 2).toArray(verts3, 6);
    miniTris.push(verts3);
    //add triangles to scene
    let c = 0;
    for(const triVerts of miniTris){
        makeTriMesh(triVerts, c);
        c++;
    }

}

function makeTriMesh(vertices, c){
    //console.log(vertices);
    const triGeo = new THREE.BufferGeometry();
    triGeo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    triGeo.computeVertexNormals();
    const triMat = new THREE.MeshBasicMaterial({
        color: defaultFaceTriColor,
        side: THREE.DoubleSide
    });
    var tri = new THREE.Mesh(triGeo, triMat);
    //assign user data
    let torientation = "";
    if(c == 0) torientation = "top";
    else if(c == 1) torientation = "right";
    else if(c == 2) torientation = "left";
    tri.userData = {
        orientation: torientation, 
        depth: currentDepth
    };
    scene.add(tri);
    activeFaceTris.push(tri);
}

function init(){

    //init scene
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 100);
    setFace(currentFace);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    //prepend so the 3d canvas sits underneath the 2d overlay canvas (#maincanvas)
    document.body.prepend(renderer.domElement);

    fractalMeshes.push(createFractalMesh(4));
    fractalMeshes.push(createFractalMesh(5));
    fractalMeshes.push(createFractalMesh(6));

    //fractal.instanceColor.needsUpdate = true;
    scene.add(fractalMeshes[currentDepth]);

    //createHighlightTris(currentFace);
    

    //const cameraLight = new THREE.PointLight(0xffffff, 5, 5, 1); //color, intensity, distance, decay
    //camera.add(cameraLight);
    //scene.add(new THREE.AmbientLight(0x404040, 5));

    //scene.add(camera);
    
    window.addEventListener('resize', onResize);
    animate();

}

function createFractalMesh(depth){
    // Lit material 
    const material = new THREE.MeshStandardMaterial({
        color: 0xffffff,          // multiplied by per-instance colour below
        roughness: 0.6,
        metalness: 0.1,
    });

    //create fractal vertices
    const nodes = createFractalPositions(depth);
    fractal = new THREE.InstancedMesh(createPyramidGeometry(), cursorHighlightMaterial, nodes.length);
    fractal.frustumCulled = false; //dont mis cull instanced meshes

    //set properties
    const m = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    //const color = new THREE.Color().setRGB(0.1, 0.1, 0.1);
    nodes.forEach((n, i) => {
        scale.setScalar(n.scale);
        m.compose(n.pos, rotation, scale);
        fractal.setMatrixAt(i, m);

        //simple vertical gradient for structure
        //const t = THREE.MathUtils.clamp(n.pos.y / H + 0.5, 0, 1);
        //color.setHSL(0.08 + t * 0.12, 0.85, 0.45 + t * 0.15);
        //fractal.setColorAt(i, color);
    });
    fractal.instanceMatrix.needsUpdate = true;
    return fractal;
}

function onResize(){
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
    setFace(currentFace); //perspective is based on aspect so update
}


// render loop
function animate() {
    requestAnimationFrame(animate);
    clock.update();
    const delta = clock.getDelta();
    // interaction effects 
    handleTriFX(delta);
    updateCameraTransition(delta);
    renderer.render(scene, camera);
}

function handleTriFX(delta){
    //handle color effects
    handleTriFillOnHover(delta);
}

function handleTriFillOnHover(delta){
    //lerp hover fill
    const alpha = 1 - Math.exp(-10 * delta);
    if(activeFaceTri.enabled){
        activeFaceTri.mesh.material.color.lerpHSL(filledFaceTriColor, alpha);
        //move along normal towards camera
        //activeFaceTri.mesh.position.addScaledVector(uniforms.uFaceNormal.value.clone(), -alpha/100);

    }
    //backfill ('un'hover)
    if(prevActiveFaceTri.enabled){
        prevActiveFaceTri.mesh.material.color.lerpHSL(defaultFaceTriColor, alpha);

        //check for when to stop backfilling
        if(Math.abs(prevActiveFaceTri.mesh.material.color.getHex() - defaultFaceTriColor.getHex()) < 1000){
            prevActiveFaceTri.mesh.material.color.set(defaultFaceTriColor);
            disableFaceTri(prevActiveFaceTri);
        }
    }

}

// misc helpers
// function lerp(start, end, t) {
//     return start + (end - start) * t; // Equivalent formula to (1 - t) * start + t * end
// }

