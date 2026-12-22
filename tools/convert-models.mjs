// Converts the original Unity assets into small web files.
// Usage: npm run models -- "<path to Assets/RocketLaunch/3DAssets>"
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize } from '@gltf-transform/functions';
import sharp from 'sharp';

const src = process.argv[2];
if (!src) throw new Error('Pass the path to the 3DAssets folder.');
const models = path.resolve('public/models');
const textures = path.resolve('public/textures');
const io = new NodeIO().registerExtensions([KHRMeshQuantization]);

const toArrayBuffer = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const readObj = (f) => new OBJLoader().parse(fs.readFileSync(path.join(src, f), 'utf8'));

/** Position + normal only, in world space, with shared vertices merged. */
function bake(mesh) {
  mesh.updateWorldMatrix(true, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', mesh.geometry.getAttribute('position').clone());
  const normal = mesh.geometry.getAttribute('normal');
  if (normal) g.setAttribute('normal', normal.clone());
  g.applyMatrix4(mesh.matrixWorld);
  if (!normal) g.computeVertexNormals();
  return mergeVertices(g, 1e-4);
}

/** Moves the parts so they sit on y = 0, centred on the axis, then scales them. */
function place(parts, scaleFor, axis) {
  const box = new THREE.Box3();
  for (const g of parts) box.union(new THREE.Box3().setFromBufferAttribute(g.getAttribute('position')));
  const c = axis ?? box.getCenter(new THREE.Vector3());
  const s = scaleFor(box.getSize(new THREE.Vector3()));
  for (const g of parts) g.translate(-c.x, -box.min.y, -c.z).scale(s.x, s.y, s.z);
}

async function writeGlb(file, parts) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  let tris = 0;
  for (const [name, g] of Object.entries(parts)) {
    const attr = (n) => doc.createAccessor().setType('VEC3').setBuffer(buffer)
      .setArray(new Float32Array(g.getAttribute(n).array));
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', attr('position'))
      .setAttribute('NORMAL', attr('normal'))
      .setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buffer).setArray(new Uint32Array(g.index.array)));
    tris += g.index.count / 3;
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  }
  await doc.transform(quantize({ quantizePosition: 14, quantizeNormal: 10 }));
  const out = path.join(models, file);
  await io.write(out, doc);
  console.log(`${file}: ${tris} triangles, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}

const uniform = (k) => new THREE.Vector3(k, k, k);

const truss = bake(new FBXLoader()
  .parse(toArrayBuffer(fs.readFileSync(path.join(src, 'AnyConv.com__model.fbx'))), '')
  .getObjectByProperty('isMesh', true));
place([truss], (s) => uniform(3 / s.y)); // 3 m tall
await writeGlb('truss.glb', { Truss: truss });

const nose = bake(readObj('_Rocket.obj').getObjectByName('Nose_Section'));
place([nose], (s) => new THREE.Vector3(0.15 / s.x, 0.63 / s.y, 0.15 / s.z)); // 150 mm x 630 mm
await writeGlb('nose.glb', { Nose: nose });

const chute = readObj('_Parachute.obj');
const canopy = bake(chute.getObjectByName('Parachute'));
const lines = bake(chute.getObjectByName('Parachute_Lines'));
place([canopy, lines], (s) => uniform(2.12 / s.x)); // main parachute, 2.12 m
await writeGlb('parachute.glb', { Canopy: canopy, Lines: lines });

// Ground texture, 4K to 1K
const ground = path.join(src, 'Materials/textures');
await sharp(path.join(ground, 'forrest_ground_01_diff_4k.jpg')).resize(1024).webp({ quality: 80 })
  .toFile(path.join(textures, 'ground_color.webp'));
const exr = new EXRLoader().setDataType(THREE.FloatType)
  .parse(toArrayBuffer(fs.readFileSync(path.join(ground, 'forrest_ground_01_nor_gl_4k.exr'))));
const channels = exr.data.length / (exr.width * exr.height);
const rgb = Buffer.alloc(exr.width * exr.height * 3);
for (let y = 0; y < exr.height; y++) {
  const row = exr.height - 1 - y; // EXR data is stored bottom-up
  for (let x = 0; x < exr.width; x++) for (let k = 0; k < 3; k++) {
    rgb[(y * exr.width + x) * 3 + k] =
      Math.max(0, Math.min(255, Math.round(exr.data[(row * exr.width + x) * channels + k] * 255)));
  }
}
await sharp(rgb, { raw: { width: exr.width, height: exr.height, channels: 3 } }).resize(1024)
  .webp({ quality: 85 }).toFile(path.join(textures, 'ground_normal.webp'));
for (const f of fs.readdirSync(textures)) {
  console.log(`${f}: ${(fs.statSync(path.join(textures, f)).size / 1024).toFixed(0)} KB`);
}
