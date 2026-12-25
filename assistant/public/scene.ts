import * as THREE from 'three';
import type { AssistantState } from '@assistant/sdk';

function roundedBox(width: number, height: number, depth: number, radius: number) {
  const geometry = new THREE.BoxGeometry(width, height, depth, 32, 24, 12);
  const { position, normal } = geometry.attributes;
  const max = new THREE.Vector3(width, height, depth).multiplyScalar(0.5).subScalar(radius);
  const min = max.clone().negate();
  const center = new THREE.Vector3();
  const direction = new THREE.Vector3();

  for (let i = 0; i < position.count; i++) {
    direction.fromBufferAttribute(position, i);
    center.copy(direction).clamp(min, max);
    direction.sub(center).normalize();
    normal.setXYZ(i, direction.x, direction.y, direction.z);
    center.addScaledVector(direction, radius);
    position.setXYZ(i, center.x, center.y, center.z);
  }
  return geometry;
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D недоступен');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { context, texture };
}

function makeDisplay() {
  const { context: ctx, texture } = surface(384, 240);
  const glass = ctx.createLinearGradient(50, 0, 130, 240);
  glass.addColorStop(0, '#44496a');
  glass.addColorStop(0.45, '#141933');
  glass.addColorStop(1, '#202442');

  let lastFrame: string | undefined;
  function draw(state: AssistantState, blink: number, glance: number) {
    const frame = `${state}:${blink}:${glance}`;
    if (frame === lastFrame) return;
    lastFrame = frame;
    ctx.fillStyle = glass;
    ctx.fillRect(0, 0, 384, 240);
    ctx.save();
    ctx.translate(192 + glance, state === 'watching' ? 130 : state === 'thinking' ? 99 : 116);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#80fffc';
    ctx.shadowColor = '#30ecff';
    ctx.shadowBlur = 18;
    for (const side of [-1, 1]) {
      const x = side * 72;
      ctx.beginPath();
      if (state === 'happy') {
        ctx.lineWidth = 17;
        ctx.moveTo(x - 23, 5);
        ctx.quadraticCurveTo(x, -44, x + 23, 5);
      } else {
        ctx.lineWidth = 31 - 22 * blink;
        const height = (state === 'watching' ? 24 : 18) * (1 - blink);
        ctx.moveTo(x - blink * 14, -height);
        ctx.lineTo(x + blink * 14, height);
      }
      ctx.stroke();
      ctx.fillStyle = '#ec9ffe';
      ctx.fillRect(side * 106 - 12, 36, 24, 7);
    }
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(-16, 31);
    ctx.quadraticCurveTo(0, state === 'thinking' ? 31 : 55, 16, 31);
    ctx.stroke();
    ctx.restore();
    texture.needsUpdate = true;
  }
  return { texture, draw };
}

export function createRobot(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 30);
  camera.position.set(0, 0, 10);
  const resize = () => {
    const size = Math.min(canvas.clientWidth, canvas.clientHeight) || 160;
    const pixels = size * Math.min(window.devicePixelRatio, 2);
    renderer.setSize(pixels, pixels, false);
  }
  new ResizeObserver(resize).observe(canvas);

  scene.add(new THREE.HemisphereLight(0xfffaff, 0x7974ae, 1.85));
  const key = new THREE.DirectionalLight(0xfffffa, 2.1);
  key.position.set(-3, 5, 4);
  const rim = new THREE.DirectionalLight(0xded4ff, 3);
  rim.position.set(4, 3, -3);
  scene.add(key, rim);

  function add<T extends THREE.Object3D>(parent: THREE.Object3D, object: T, x: number, y: number, z: number) {
    object.position.set(x, y, z);
    parent.add(object);
    return object;
  }
  const sphere = new THREE.SphereGeometry(1, 40, 24);
  function oval(parent: THREE.Object3D, material: THREE.Material, x: number, y: number, z: number,
                rx: number, ry: number, rz: number) {
    const mesh = add(parent, new THREE.Mesh(sphere, material), x, y, z);
    mesh.scale.set(rx, ry, rz);
    return mesh;
  }

  const shell = new THREE.MeshStandardMaterial({ color: 0xf5f6ff, roughness: 0.3 });
  const purple = new THREE.MeshStandardMaterial({ color: 0x9462fa, roughness: 0.26 });
  const joint = new THREE.MeshStandardMaterial({ color: 0x373154 });
  const led = new THREE.MeshBasicMaterial({ color: 0x80fffc });
  const robot = add(scene, new THREE.Group(), 0, 0, 0);
  const head = add(robot, new THREE.Group(), 0, 0.42, 0);
  const display = makeDisplay();
  const glass = new THREE.MeshBasicMaterial({ map: display.texture });
  add(head, new THREE.Mesh(roundedBox(2.45, 1.68, 1.55, 0.65), shell), 0, 0, 0);
  add(head, new THREE.Mesh(roundedBox(2.15, 1.34, 0.86, 0.42), glass), 0, -0.035, 0.46);

  const aerial = add(head, new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.06, 0.47), joint), 0.66, 0.96, 0);
  aerial.rotation.z = -0.38;
  oval(aerial, purple, 0, 0.24, 0, 0.17, 0.17, 0.17);
  oval(aerial, led, 0, 0.24, 0.14, 0.07, 0.07, 0.04);

  oval(robot, joint, 0, -0.43, 0, 0.38, 0.25, 0.38);
  oval(robot, shell, 0, -0.88, 0, 0.68, 0.57, 0.59);
  oval(robot, purple, 0, -1.32, 0, 0.41, 0.17, 0.4);
  oval(robot, purple, 0, -0.87, 0.56, 0.22, 0.22, 0.075);
  oval(robot, led, 0, -0.87, 0.63, 0.105, 0.105, 0.035);

  const arms = [-1, 1].map(side => {
    oval(head, purple, side * 1.2, 0, 0, 0.23, 0.42, 0.4);
    oval(head, shell, side * 1.36, 0, 0, 0.11, 0.29, 0.29);
    const arm = add(robot, new THREE.Group(), side * 0.67, -0.63, 0);
    oval(arm, joint, 0, 0, 0, 0.18, 0.18, 0.18);
    oval(arm, shell, 0, -0.34, 0, 0.22, 0.43, 0.25);
    return arm;
  });

  const shadow = surface(128, 128);
  const gradient = shadow.context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, '#48318f55');
  gradient.addColorStop(1, '#48318f00');
  shadow.context.fillStyle = gradient;
  shadow.context.fillRect(0, 0, 128, 128);
  const shade = add(scene, new THREE.Sprite(new THREE.SpriteMaterial({ map: shadow.texture })), 0, -1.77, 0);

  let state: AssistantState = 'idle';
  let lastFrame = 0;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  renderer.setAnimationLoop(ms => {
    if (ms - lastFrame < 32) return;
    const blend = 1 - Math.exp((lastFrame - ms) / 130);
    lastFrame = ms;
    const time = reducedMotion.matches ? 0 : ms / 1000;
    const watch = state === 'watching';
    const think = state === 'thinking';
    const happy = state === 'happy';
    const float = Math.sin(time * (happy ? 8 : 2.5));
    const blink = Math.max(0, 1 - Math.abs(time % 4.3 - 3.9) * 10);
    const scan = Math.sin(time * 4);
    display.draw(state, blink, watch ? -18 + Math.round(scan * 12) : think ? 24 : 0);
    robot.position.y = float * (happy ? 0.14 : 0.075);
    shade.scale.set(2.1 - robot.position.y * 2, 0.33, 1);
    robot.rotation.y = -0.16;
    const ease = (value: number, target: number) => THREE.MathUtils.lerp(value, target, blend);
    head.rotation.x = ease(head.rotation.x, watch ? 0.33 : think ? -0.27 : 0.04);
    head.rotation.y = ease(head.rotation.y, watch ? -0.23 + scan * 0.09 : think ? 0.48 : 0);
    head.rotation.z = ease(head.rotation.z, think ? 0.2 : happy ? float * 0.11 : -0.055);
    arms[0].rotation.z = ease(arms[0].rotation.z, happy ? -1.35 : -0.5 - float * 0.09);
    arms[1].rotation.z = ease(arms[1].rotation.z, happy ? 2.12 + scan * 0.5 : think ? -1.84 : 0.5 + float * 0.09);
    arms[1].rotation.x = ease(arms[1].rotation.x, think ? -1.05 : 0);
    renderer.render(scene, camera);
  });

  return (next: AssistantState) => { state = next; };
}
