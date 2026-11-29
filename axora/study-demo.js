const demo = document.querySelector('#study-demo');
const size = 96;
const center = (size - 1) / 2;
const position = [47, 47, 47];
const volume = new Int16Array(size ** 3);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const voxel = (x, y, z) => volume[(z * size + y) * size + x];

function ellipsoid(x, y, z, rx, ry, rz) {
  return (x / rx) ** 2 + (y / ry) ** 2 + (z / rz) ** 2;
}

// Build an illustrative CT phantom in memory. All three views sample these same voxels.
for (let z = 0; z < size; z++) {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - center;
      const dy = y - center;
      const dz = z - center;
      const skull = ellipsoid(dx, dy, dz - 6, 33, 38, 39);
      const brain = ellipsoid(dx, dy - 1, dz - 6, 29, 34, 35);
      const jaw = ellipsoid(dx, dy + 14, dz + 22, 24, 23, 21);
      const jawInterior = ellipsoid(dx, dy + 12, dz + 20, 20, 19, 18);
      let density = -1000;
      if (skull < 1.08 || jaw < 1.12) density = 22;
      if (skull < 1 && brain >= 1) density = 850;
      if (jaw < 1 && jawInterior >= 1) density = 650;
      if (brain < 1) {
        density = 42 + 5 * Math.sin(dx * .36 + dy * .14) * Math.cos(dy * .42 + dz * .22);
        if (ellipsoid(Math.abs(dx) - 6, dy + 2, dz - 8, 4.5, 15, 18) < 1) density = 8;
      }
      if (ellipsoid(Math.abs(dx) - 15, dy + 31, dz + 7, 10, 14, 9) < 1 && density > -1000) density = -210;
      if (ellipsoid(dx, dy + 34, dz + 17, 5, 13, 10) < 1 && density > -1000) density = -390;
      volume[(z * size + y) * size + x] = density;
    }
  }
}

const planes = {
  slice: [0, 1, 2],
  axial: [0, 1, 2],
  sagittal: [1, 2, 0],
  coronal: [0, 2, 1],
};
const canvases = [...demo.querySelectorAll('[data-plane]')];
const ranges = [...demo.querySelectorAll('[data-axis]')];
const sliceReadout = demo.querySelector('output');
const modes = [...demo.querySelectorAll('[data-mode]')];
let mode = 'slice';

function drawPlane(canvas) {
  const [horizontal, vertical, depth] = planes[canvas.dataset.plane];
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const point = [...position];
  for (let y = 0; y < size; y++) {
    point[vertical] = y;
    for (let x = 0; x < size; x++) {
      point[horizontal] = x;
      const density = voxel(...point);
      const tone = clamp((density + 36) * 1.65, 0, 255);
      const offset = (y * size + x) * 4;
      image.data[offset] = tone;
      image.data[offset + 1] = tone;
      image.data[offset + 2] = tone;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  if (mode === 'mpr') {
    const x = position[horizontal] + .5;
    const y = position[vertical] + .5;
    context.strokeStyle = ['#63c7ff', '#ffb879', '#80e4bc'][depth];
    context.lineWidth = .55;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, size);
    context.moveTo(0, y);
    context.lineTo(size, y);
    context.stroke();
  }
}

function drawSlices() {
  for (const range of ranges) range.value = position[Number(range.dataset.axis)] + 1;
  sliceReadout.value = (position[2] + 1) + ' / ' + size;
  for (const canvas of canvases) {
    if ((canvas.dataset.plane === 'slice') === (mode === 'slice')) drawPlane(canvas);
  }
}

const volumeCanvas = demo.querySelector('#volume-canvas');
const initialYaw = 28;
const initialPitch = 16;
let yaw = initialYaw;
let pitch = initialPitch;
let pendingRender = 0;
let panX = 0;
let panY = 0;
let zoom = 1;
let dragMode = 'rotate';

function drawVolume() {
  const context = volumeCanvas.getContext('2d');
  const width = volumeCanvas.width;
  const height = volumeCanvas.height;
  const image = context.createImageData(width, height);
  const theta = yaw * Math.PI / 180;
  const phi = pitch * Math.PI / 180;
  const right = [Math.cos(theta), Math.sin(theta), 0];
  const up = [-Math.sin(theta) * Math.sin(phi), Math.cos(theta) * Math.sin(phi), Math.cos(phi)];
  const forward = [-Math.sin(theta) * Math.cos(phi), Math.cos(theta) * Math.cos(phi), -Math.sin(phi)];
  const scale = 104 / (width * zoom);

  // Orthographic ray casting through the volume, accumulating bone opacity front to back.
  for (let row = 0; row < height; row++) {
    const v = (height / 2 - row + panY) * scale;
    for (let column = 0; column < width; column++) {
      const u = (column - width / 2 - panX) * scale;
      const ox = center + u * right[0] + v * up[0];
      const oy = center + u * right[1] + v * up[1];
      const oz = center + v * up[2];
      let light = 0;
      let opacity = 0;
      for (let t = -66; t < 66 && opacity < .985; t += 1.05) {
        const x = Math.round(ox + t * forward[0]);
        const y = Math.round(oy + t * forward[1]);
        const z = Math.round(oz + t * forward[2]);
        if (x < 1 || y < 1 || z < 1 || x >= size - 1 || y >= size - 1 || z >= size - 1) continue;
        const density = voxel(x, y, z);
        if (density < 500) continue;

        const nx = voxel(x - 1, y, z) - voxel(x + 1, y, z);
        const ny = voxel(x, y - 1, z) - voxel(x, y + 1, z);
        const nz = voxel(x, y, z - 1) - voxel(x, y, z + 1);
        const length = Math.hypot(nx, ny, nz);
        const facing = length ? -(nx * forward[0] + ny * forward[1] + nz * forward[2]) / length : .18;
        const overhead = length ? (nx * up[0] + ny * up[1] + nz * up[2]) / length : 0;
        const shade = clamp(.38 + Math.max(facing, 0) * .51 + overhead * .17, .18, 1);
        const contribution = (1 - opacity) * (density > 750 ? .35 : .25);
        light += contribution * shade;
        opacity += contribution;
      }
      const offset = (row * width + column) * 4;
      image.data[offset] = 5 + 199 * light;
      image.data[offset + 1] = 11 + 221 * light;
      image.data[offset + 2] = 19 + 236 * light;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
}

function scheduleVolume() {
  if (pendingRender) return;
  pendingRender = requestAnimationFrame(() => {
    pendingRender = 0;
    if (mode === 'volume') drawVolume();
  });
}

for (const button of modes) {
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    for (const item of modes) {
      const selected = item === button;
      item.setAttribute('aria-pressed', String(selected));
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    }
    if (mode === 'volume') scheduleVolume();
    else drawSlices();
  });
}

for (const range of ranges) {
  range.addEventListener('input', () => {
    position[Number(range.dataset.axis)] = Number(range.value) - 1;
    drawSlices();
  });
}

function trackDrag(canvas, begin, move) {
  let pointer = null;
  canvas.addEventListener('pointerdown', (event) => {
    if (pointer !== null || event.button !== 0) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    begin(event);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId === pointer) move(event);
  });
  canvas.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === pointer) pointer = null;
  });
}

function setSlice(value) {
  const next = clamp(value, 0, size - 1);
  if (next === position[2]) return;
  position[2] = next;
  drawSlices();
}

const sliceCanvas = canvases.find((canvas) => canvas.dataset.plane === 'slice');
let sliceStart = 0;
let sliceOrigin = 0;
trackDrag(sliceCanvas, (event) => {
  sliceStart = event.clientY;
  sliceOrigin = position[2];
}, (event) => {
  setSlice(sliceOrigin + Math.round((event.clientY - sliceStart) / 5));
});
sliceCanvas.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  setSlice(position[2] + (event.key === 'ArrowUp' ? -1 : 1));
});

for (const canvas of canvases) {
  if (canvas === sliceCanvas) continue;
  const [horizontal, vertical] = planes[canvas.dataset.plane];
  const moveCrosshairs = (event) => {
    const bounds = canvas.getBoundingClientRect();
    position[horizontal] = clamp(Math.floor((event.clientX - bounds.left) / bounds.width * size), 0, size - 1);
    position[vertical] = clamp(Math.floor((event.clientY - bounds.top) / bounds.height * size), 0, size - 1);
    drawSlices();
  };
  trackDrag(canvas, moveCrosshairs, moveCrosshairs);
}

const dragModes = [...demo.querySelectorAll('[data-drag-mode]')];
for (const button of dragModes) {
  button.addEventListener('click', () => {
    dragMode = button.dataset.dragMode;
    for (const item of dragModes) item.setAttribute('aria-pressed', String(item === button));
    volumeCanvas.dataset.dragMode = dragMode;
  });
}

function moveVolume(dx, dy, action) {
  if (action === 'pan') {
    const pixelsPerCssPixel = volumeCanvas.width / volumeCanvas.getBoundingClientRect().width;
    const limit = volumeCanvas.width * .85;
    panX = clamp(panX + dx * pixelsPerCssPixel, -limit, limit);
    panY = clamp(panY + dy * pixelsPerCssPixel, -limit, limit);
  } else {
    yaw = ((yaw + dx * .75 + 540) % 360) - 180;
    pitch = clamp(pitch + dy * .65, -85, 85);
  }
  scheduleVolume();
}

function zoomVolume(factor) {
  zoom = clamp(zoom * factor, .55, 3.5);
  scheduleVolume();
}

for (const button of demo.querySelectorAll('[data-zoom]')) {
  button.addEventListener('click', () => zoomVolume(button.dataset.zoom === 'in' ? 1.2 : 1 / 1.2));
}

demo.querySelector('#volume-reset').addEventListener('click', () => {
  yaw = initialYaw;
  pitch = initialPitch;
  panX = 0;
  panY = 0;
  zoom = 1;
  scheduleVolume();
});

let lastX = 0;
let lastY = 0;
trackDrag(volumeCanvas, (event) => {
  lastX = event.clientX;
  lastY = event.clientY;
}, (event) => {
  moveVolume(event.clientX - lastX, event.clientY - lastY, event.shiftKey ? 'pan' : dragMode);
  lastX = event.clientX;
  lastY = event.clientY;
});

volumeCanvas.addEventListener('keydown', (event) => {
  const offsets = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] };
  if (Object.hasOwn(offsets, event.key)) {
    event.preventDefault();
    moveVolume(...offsets[event.key], event.shiftKey ? 'pan' : dragMode);
  }
  if (['+', '=', '-'].includes(event.key)) {
    event.preventDefault();
    zoomVolume(event.key === '-' ? 1 / 1.2 : 1.2);
  }
});

demo.hidden = false;
drawSlices();
