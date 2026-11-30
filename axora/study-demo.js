const demo = document.querySelector('#study-demo');
const find = (selector) => demo.querySelector(selector);
const size = 144;
const center = (size - 1) / 2;
const position = [72, 72, 72];
const studies = {
  chest: { spacing: 2.8, preset: 'lung' },
  cardiac: { spacing: 3.4, preset: 'angio' },
};
const presets = {
  abdomen: [60, 400], angio: [300, 600], bone: [300, 1500],
  brain: [40, 80], chest: [40, 400], lung: [-600, 1500],
};
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
let volume;
let study;
let activeLoad;
const voxel = (x, y, z) => volume[(z * size + y) * size + x];

const planes = {
  slice: [0, 1, 2],
  axial: [0, 1, 2],
  sagittal: [1, 2, 0],
  coronal: [0, 2, 1],
};
const canvases = [...demo.querySelectorAll('[data-plane]')];
const ranges = [...demo.querySelectorAll('[data-axis]')];
const sliceReadout = find('.demo-range output');
const modes = [...demo.querySelectorAll('[data-mode]')];
let mode = 'slice';

const preset = find('#window-preset');
const level = find('#window-level');
const width = find('#window-width');
const projection = find('#projection');
const slab = find('#slab');
const crosshairs = find('#crosshairs');
const imageTool = find('#image-tool');
const readout = find('#measurement');
const clearMeasurement = find('#clear-measurement');
const sliceHint = find('#slice-hint');
const mprHint = find('#mpr-hint');
const toolHints = {
  window: 'Drag sideways to adjust width and up or down to adjust level.',
  pan: 'Drag to move the image.',
  distance: 'Drag between two points to measure the distance.',
  probe: 'Tap or click a point to read its density in HU.',
};

function updateToolHint() {
  const tool = imageTool.value;
  demo.dataset.imageTool = tool;
  sliceHint.textContent = toolHints[tool] ?? 'Drag up or down to browse slices.';
  mprHint.textContent = toolHints[tool] ?? 'Drag in any plane to move the linked crosshairs.';
}

imageTool.addEventListener('change', updateToolHint);

const renderPreset = find('#render-preset');
const orientation = find('#orientation');
const scratch = document.createElement('canvas');
scratch.width = scratch.height = size;
const pixels = scratch.getContext('2d').createImageData(size, size);
const imageDefaults = { zoom: 1, x: 0, y: 0, rotation: 0, flip: false, invert: false };
let imageView = { ...imageDefaults };
let measurement;

function drawPlane(canvas) {
  const [horizontal, vertical, depth] = planes[canvas.dataset.plane];
  const context = canvas.getContext('2d');
  const point = [...position];
  const project = mode === 'mpr' ? projection.value : 'slice';
  const radius = project === 'slice' ? 0 : Math.floor(Number(slab.value) / 2);
  const first = Math.max(0, position[depth] - radius);
  const last = Math.min(size - 1, position[depth] + radius);
  const windowWidth = Math.max(1, Number(width.value));
  const black = Number(level.value) - windowWidth / 2;
  for (let y = 0; y < size; y++) {
    point[vertical] = y;
    for (let x = 0; x < size; x++) {
      point[horizontal] = x;
      point[depth] = first;
      let density = voxel(...point);
      for (let sample = first + 1; sample <= last; sample++) {
        point[depth] = sample;
        const value = voxel(...point);
        if (project === 'max') density = Math.max(density, value);
        else if (project === 'min') density = Math.min(density, value);
        else density += value;
      }
      if (project === 'mean') density /= last - first + 1;
      const gray = clamp((density - black) * 255 / windowWidth, 0, 255);
      const tone = imageView.invert ? 255 - gray : gray;
      const offset = (y * size + x) * 4;
      pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = tone;
      pixels.data[offset + 3] = 255;
    }
  }
  scratch.getContext('2d').putImageData(pixels, 0, 0);
  context.clearRect(0, 0, size, size);
  context.save();
  context.translate(size / 2 + imageView.x, size / 2 + imageView.y);
  context.rotate(imageView.rotation * Math.PI / 2);
  context.scale(imageView.zoom * (imageView.flip ? -1 : 1), imageView.zoom);
  context.translate(-size / 2, -size / 2);
  context.drawImage(scratch, 0, 0);
  context.lineWidth = .65 / imageView.zoom;
  if (mode === 'mpr' && crosshairs.checked) {
    const x = position[horizontal] + .5;
    const y = position[vertical] + .5;
    const colors = ['#63c7ff', '#ffb879', '#80e4bc'];
    context.strokeStyle = colors[horizontal];
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, size);
    context.stroke();
    context.strokeStyle = colors[vertical];
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(size, y);
    context.stroke();
  }
  if (measurement?.plane === canvas.dataset.plane && measurement.depth === position[depth]) {
    const { start, end, probe } = measurement;
    context.strokeStyle = '#ffd28d';
    context.beginPath();
    if (probe) {
      context.arc(start.x + .5, start.y + .5, 2 / imageView.zoom, 0, Math.PI * 2);
    } else {
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
    }
    context.stroke();
  }
  context.restore();
}

function drawSlices() {
  if (!volume) return;
  for (const range of ranges) range.value = position[Number(range.dataset.axis)] + 1;
  showMeasurement();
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
  const up = [-Math.sin(theta) * Math.sin(phi), Math.cos(theta) * Math.sin(phi), -Math.cos(phi)];
  const forward = [-Math.sin(theta) * Math.cos(phi), Math.cos(theta) * Math.cos(phi), Math.sin(phi)];
  const scale = size / (width * zoom);
  const reach = Math.sqrt(3) * size / 2;
  const threshold = Number(renderPreset.value);

  // Orthographic ray casting through the volume, accumulating tissue opacity front to back.
  for (let row = 0; row < height; row++) {
    const v = (height / 2 - row + panY) * scale;
    for (let column = 0; column < width; column++) {
      const u = (column - width / 2 - panX) * scale;
      const ox = center + u * right[0] + v * up[0];
      const oy = center + u * right[1] + v * up[1];
      const oz = center + v * up[2];
      let light = 0;
      let opacity = 0;
      for (let t = -reach; t < reach && opacity < .985; t += 1.35) {
        const x = Math.round(ox + t * forward[0]);
        const y = Math.round(oy + t * forward[1]);
        const z = Math.round(oz + t * forward[2]);
        if (x < 1 || y < 1 || z < 1 || x >= size - 1 || y >= size - 1 || z >= size - 1) continue;
        const density = voxel(x, y, z);
        if (density < threshold) continue;

        const nx = voxel(x - 1, y, z) - voxel(x + 1, y, z);
        const ny = voxel(x, y - 1, z) - voxel(x, y + 1, z);
        const nz = voxel(x, y, z - 1) - voxel(x, y, z + 1);
        const length = Math.hypot(nx, ny, nz);
        const facing = length ? -(nx * forward[0] + ny * forward[1] + nz * forward[2]) / length : .18;
        const overhead = length ? (nx * up[0] + ny * up[1] + nz * up[2]) / length : 0;
        const shade = clamp(.38 + Math.max(facing, 0) * .51 + overhead * .17, .18, 1);
        const contribution = (1 - opacity) * clamp((density - threshold) / 1200 + .06, .06, .45);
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
    if (mode === 'volume' && volume) drawVolume();
  });
}

for (const button of modes) {
  button.addEventListener('click', () => {
    stopCine();
    mode = button.dataset.mode;
    find('#image-tools').hidden = mode === 'volume';
    showMeasurement();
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
    stopCine();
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

const sliceCanvas = find('[data-plane="slice"]');
function canvasPoint(canvas, event) {
  const bounds = canvas.getBoundingClientRect();
  const transform = new DOMMatrix()
    .translate(size / 2 + imageView.x, size / 2 + imageView.y)
    .rotate(imageView.rotation * 90)
    .scale(imageView.zoom * (imageView.flip ? -1 : 1), imageView.zoom)
    .translate(-size / 2, -size / 2);
  const point = transform.inverse().transformPoint(new DOMPoint(
    (event.clientX - bounds.left) * canvas.width / bounds.width,
    (event.clientY - bounds.top) * canvas.height / bounds.height,
  ));
  return { x: clamp(point.x, 0, size - 1), y: clamp(point.y, 0, size - 1) };
}

function showMeasurement() {
  clearMeasurement.disabled = !measurement;
  if (!measurement || !volume) {
    readout.value = '';
    return;
  }
  const { start, end, depth, plane, probe } = measurement;
  const [h, v, d] = planes[plane];
  if ((mode === 'slice') !== (plane === 'slice') || position[d] !== depth) {
    readout.value = '';
  } else if (probe) {
    const point = [...position];
    point[h] = Math.round(start.x);
    point[v] = Math.round(start.y);
    readout.value = `${voxel(...point)} HU (resampled voxel)`;
  } else {
    const mm = Math.hypot(end.x - start.x, end.y - start.y) * study.spacing;
    readout.value = `Approx. ${mm.toFixed(1)} mm`;
  }
}

for (const canvas of canvases) {
  canvas.tabIndex = 0;
  const plane = canvas.dataset.plane;
  const [horizontal, vertical, depth] = planes[plane];
  let origin;
  const moveCrosshairs = (event) => {
    const point = canvasPoint(canvas, event);
    position[horizontal] = Math.round(point.x);
    position[vertical] = Math.round(point.y);
  };
  trackDrag(canvas, (event) => {
    stopCine();
    origin = { x: event.clientX, y: event.clientY, position: position[depth],
      panX: imageView.x, panY: imageView.y, level: Number(level.value), width: Number(width.value),
      tool: imageTool.value };
    if (origin.tool === 'navigate' && canvas !== sliceCanvas) moveCrosshairs(event);
    if (['probe', 'distance'].includes(origin.tool)) {
      const point = canvasPoint(canvas, event);
      measurement = { plane, depth: position[depth], start: point, end: point, probe: origin.tool === 'probe' };
    }
    drawSlices();
  }, (event) => {
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    if (origin.tool === 'navigate') {
      if (canvas === sliceCanvas) position[depth] = clamp(origin.position + Math.round(dy / 5), 0, size - 1);
      else moveCrosshairs(event);
    } else if (origin.tool === 'window') {
      setWindow('custom', clamp(Math.round(origin.level + dy * 4), -1024, 3071),
        clamp(Math.round(origin.width + dx * 4), 1, 4096));
    } else if (origin.tool === 'pan') {
      const scale = size / canvas.getBoundingClientRect().width;
      imageView.x = clamp(origin.panX + dx * scale, -size, size);
      imageView.y = clamp(origin.panY + dy * scale, -size, size);
    } else if (origin.tool === 'distance' && measurement?.plane === plane) {
      measurement.end = canvasPoint(canvas, event);
    }
    drawSlices();
  });
  function browse(step) {
    stopCine();
    position[depth] = clamp(position[depth] + step, 0, size - 1);
    drawSlices();
  }
  canvas.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    browse(event.key === 'ArrowUp' ? -1 : 1);
  });
  canvas.addEventListener('wheel', (event) => {
    if (document.activeElement !== canvas || event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    browse(Math.sign(event.deltaY));
  }, { passive: false });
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
    pitch = clamp(pitch + dy * .65, -90, 90);
    orientation.value = "custom";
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

function resetVolume() {
  yaw = initialYaw;
  pitch = initialPitch;
  panX = 0;
  panY = 0;
  zoom = 1;
  orientation.value = 'oblique';
  scheduleVolume();
}
find('#volume-reset').addEventListener('click', resetVolume);
renderPreset.addEventListener('change', scheduleVolume);
orientation.addEventListener('change', () => {
  [yaw, pitch] = {
    oblique: [initialYaw, initialPitch], anterior: [0, 0], posterior: [180, 0],
    lateral: [90, 0], superior: [0, 90],
  }[orientation.value];
  panX = panY = 0;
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

const cineButton = find('#cine');
const cineSpeed = find('#cine-speed');
let cineTimer;
function stopCine() {
  clearInterval(cineTimer);
  cineTimer = undefined;
  cineButton.textContent = 'Play cine';
  cineButton.setAttribute('aria-pressed', 'false');
}
function startCine() {
  stopCine();
  cineTimer = setInterval(() => setSlice((position[2] + 1) % size), 1000 / Number(cineSpeed.value));
  cineButton.textContent = 'Pause cine';
  cineButton.setAttribute('aria-pressed', 'true');
}
cineButton.addEventListener('click', () => cineTimer ? stopCine() : startCine());
cineSpeed.addEventListener('change', () => { if (cineTimer) startCine(); });
for (const button of demo.querySelectorAll('[data-step]')) {
  button.addEventListener('click', () => {
    stopCine();
    setSlice(position[2] + Number(button.dataset.step));
  });
}

function setWindow(name, wl, ww) {
  preset.value = name;
  level.value = wl;
  width.value = ww;
}
preset.addEventListener('change', () => {
  if (presets[preset.value]) setWindow(preset.value, ...presets[preset.value]);
  drawSlices();
});
for (const input of [level, width]) {
  input.addEventListener('input', () => {
    preset.value = 'custom';
    drawSlices();
  });
  input.addEventListener('change', () => {
    input.value = clamp(Number(input.value), Number(input.min), Number(input.max));
    drawSlices();
  });
}
function syncImageTools() {
  find('[data-image-action="invert"]').setAttribute('aria-pressed', String(imageView.invert));
  find('[data-image-action="flip"]').setAttribute('aria-pressed', String(imageView.flip));
  slab.disabled = projection.value === 'slice';
}
for (const button of demo.querySelectorAll('[data-image-action]')) {
  button.addEventListener('click', () => {
    const action = button.dataset.imageAction;
    if (action === 'invert' || action === 'flip') imageView[action] = !imageView[action];
    if (action === 'rotate') imageView.rotation = (imageView.rotation + 1) % 4;
    if (action === 'zoom-in') imageView.zoom = clamp(imageView.zoom * 1.2, .55, 4);
    if (action === 'zoom-out') imageView.zoom = clamp(imageView.zoom / 1.2, .55, 4);
    if (action === 'reset') {
      imageView = { ...imageDefaults };
      setWindow(study.preset, ...presets[study.preset]);
    }
    syncImageTools();
    drawSlices();
  });
}
for (const control of [projection, slab, crosshairs]) {
  control.addEventListener('change', () => {
    syncImageTools();
    drawSlices();
  });
}
clearMeasurement.addEventListener('click', () => {
  measurement = undefined;
  drawSlices();
});

const poster = document.querySelector('#demo-poster');
const picker = find('#demo-study');
const controls = find('#demo-controls');
const status = find('#demo-status');
const cache = new Map();
const keyViews = new Map();
const restore = find('#restore-view');
find('#save-view').addEventListener('click', () => {
  keyViews.set(picker.value, {
    mode, position: [...position], imageView: { ...imageView },
    window: [preset.value, level.value, width.value],
    projection: projection.value, slab: slab.value, crosshairs: crosshairs.checked,
    camera: { yaw, pitch, panX, panY, zoom },
    renderPreset: renderPreset.value, orientation: orientation.value,
  });
  restore.disabled = false;
  find('#key-view-status').textContent = 'Key view saved for this study.';
});
restore.addEventListener('click', () => {
  const saved = keyViews.get(picker.value);
  position.splice(0, position.length, ...saved.position);
  imageView = { ...saved.imageView };
  setWindow(...saved.window);
  projection.value = saved.projection;
  slab.value = saved.slab;
  crosshairs.checked = saved.crosshairs;
  ({ yaw, pitch, panX, panY, zoom } = saved.camera);
  renderPreset.value = saved.renderPreset;
  orientation.value = saved.orientation;
  syncImageTools();
  find(`[data-mode="${saved.mode}"]`).click();
  find('#key-view-status').textContent = 'Key view restored.';
});

find('#export-view').addEventListener('click', () => {
  let canvas = mode === 'volume' ? volumeCanvas : sliceCanvas;
  if (mode === 'volume') drawVolume();
  if (mode === 'mpr') {
    canvas = document.createElement('canvas');
    canvas.width = size * 3;
    canvas.height = size;
    const context = canvas.getContext('2d');
    canvases.filter((item) => item !== sliceCanvas).forEach((item, index) => {
      context.drawImage(item, index * size, 0);
    });
  }
  const name = `axora-${picker.value}-${mode}.png`;
  canvas.toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
});

async function loadStudy() {
  activeLoad?.abort();
  const request = new AbortController();
  activeLoad = request;
  const name = picker.value;
  controls.disabled = true;
  find('#key-view-status').textContent = '';
  stopCine();
  volume = undefined;
  status.textContent = `Loading ${picker.selectedOptions[0].textContent}…`;
  try {
    let data = cache.get(name);
    if (!data) {
      const response = await fetch(`studies/${name}.bin.gz`, { signal: request.signal });
      if (!response.ok) throw new Error(`Study download failed (${response.status})`);
      const bytes = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      if (bytes.byteLength !== size ** 3 * 2) throw new Error('Unexpected study dimensions');
      data = new Int16Array(bytes);
      cache.set(name, data);
    }
    if (request.signal.aborted) return;
    volume = data;
    study = studies[name];
    position.fill(Math.round(center));
    imageView = { ...imageDefaults };
    measurement = undefined;
    imageTool.value = 'navigate';
    updateToolHint();
    projection.value = 'slice';
    crosshairs.checked = true;
    renderPreset.value = name === 'cardiac' ? '200' : '350';
    resetVolume();
    setWindow(study.preset, ...presets[study.preset]);
    syncImageTools();
    restore.disabled = !keyViews.has(name);
    poster.hidden = true;
    controls.disabled = false;
    status.textContent = '';
    if (mode === 'volume') scheduleVolume();
    else drawSlices();
  } catch (error) {
    if (request.signal.aborted) return;
    status.textContent = 'Could not load the study. Select another study or reload to retry.';
    console.error(error);
  }
}

for (const canvas of canvases) canvas.width = canvas.height = size;
for (const range of ranges) range.max = size;
picker.addEventListener('change', loadStudy);
demo.hidden = false;
loadStudy();
