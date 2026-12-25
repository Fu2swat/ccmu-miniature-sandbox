import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface CameraBookmark {
  id: string;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  zoom: number;
}

export const CAMERA_BOOKMARKS: CameraBookmark[] = [
  {
    id: 'overview',
    label: '全景总览',
    pos: [195, 162, 195],
    target: [0, -6, 2],
    zoom: 0.92,
  },
  {
    id: 'jinye',
    label: '进业桥',
    pos: [85, 76, 125],
    target: [10, 0, 26],
    zoom: 2.85,
  },
  {
    id: 'sports',
    label: '南操场',
    pos: [105, 92, 175],
    target: [10, 0, 68],
    zoom: 2.35,
  },
  {
    id: 'cloverleaf',
    label: '菜户营立交',
    pos: [-165, 118, -10],
    target: [-62, 3, -72],
    zoom: 1.95,
  },
  {
    id: 'subway',
    label: '地铁14号线',
    pos: [225, 22, 138],
    target: [92, -14, 44],
    zoom: 2.4,
  },
];

export class CameraRig {
  public readonly camera: THREE.OrthographicCamera;
  public readonly controls: OrbitControls;
  private frustumSize = 250;

  private animGoal: {
    pos: THREE.Vector3;
    target: THREE.Vector3;
    zoom: number;
  } | null = null;

  constructor(domElement: HTMLElement, width: number, height: number) {
    const aspect = width / Math.max(1, height);
    this.camera = new THREE.OrthographicCamera(
      (-this.frustumSize * aspect) / 2,
      (this.frustumSize * aspect) / 2,
      this.frustumSize / 2,
      -this.frustumSize / 2,
      -300,
      900
    );

    const def = CAMERA_BOOKMARKS[0];
    this.camera.position.set(...def.pos);
    this.camera.zoom = def.zoom;
    this.camera.updateProjectionMatrix();

    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.target.set(...def.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minZoom = 0.65;
    this.controls.maxZoom = 5.5;
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = 1.48; // Allows inspecting vertical strata & subway cutaway cleanly!
    this.controls.update();

    // Cancel auto-transition when user interacts directly
    this.controls.addEventListener('start', () => {
      this.animGoal = null;
    });
  }

  public flyTo(pos: [number, number, number], target: [number, number, number], zoom: number): void {
    this.animGoal = {
      pos: new THREE.Vector3(...pos),
      target: new THREE.Vector3(...target),
      zoom,
    };
  }

  public goToBookmark(id: string): void {
    const bm = CAMERA_BOOKMARKS.find((b) => b.id === id);
    if (!bm) return;
    this.flyTo(bm.pos, bm.target, bm.zoom);
  }

  public focusLandmark(target: [number, number, number], zoom: number): void {
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).normalize();
    const dist = 165;
    const pos: [number, number, number] = [
      target[0] + dir.x * dist,
      Math.max(48, target[1] + dir.y * dist),
      target[2] + dir.z * dist,
    ];
    this.flyTo(pos, target, zoom);
  }

  public update(dt: number): void {
    if (this.animGoal) {
      const k = Math.min(1, dt * 4.2);
      this.camera.position.lerp(this.animGoal.pos, k);
      this.controls.target.lerp(this.animGoal.target, k);
      this.camera.zoom = THREE.MathUtils.lerp(this.camera.zoom, this.animGoal.zoom, k);
      this.camera.updateProjectionMatrix();

      if (
        this.camera.position.distanceTo(this.animGoal.pos) < 0.35 &&
        this.controls.target.distanceTo(this.animGoal.target) < 0.2 &&
        Math.abs(this.camera.zoom - this.animGoal.zoom) < 0.01
      ) {
        this.animGoal = null;
      }
    }
    this.controls.update();
  }

  public resize(width: number, height: number): void {
    const aspect = width / Math.max(1, height);
    this.camera.left = (-this.frustumSize * aspect) / 2;
    this.camera.right = (this.frustumSize * aspect) / 2;
    this.camera.top = this.frustumSize / 2;
    this.camera.bottom = -this.frustumSize / 2;
    this.camera.updateProjectionMatrix();
  }
}
