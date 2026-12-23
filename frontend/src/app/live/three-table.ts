import {
  CanvasTexture,
  Color,
  CubeTexture,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  Vector3,
  WebGLRenderer,
  Material,
  Matrix4,
} from 'three';
import {toCss, type Rgb} from '../vision/color';
import {markingPath, type TableProfile, type Team} from '../vision/table';
import {type Camera, counterDepth, tilt, type Vec3} from './simulator-camera';
import type {TableAppearance, TablePose} from './table-renderer';
import {cabinet, playingRod, type Materials} from './table-mesh';
import {beadFinish, TABLE_ACCENTS, type TableStyle} from './table-styles';
import {fieldInlays} from './table-inlays';

/** Exact off-axis pinhole frustum used by the detector and pointer projection. Millimetres
 * map directly to Three coordinates, with the field in XY and positive Z up. */
export function syncCamera(
  view: Camera,
  camera: PerspectiveCamera,
  width: number,
  height: number,
): void {
  const v = (p: Vec3) => new Vector3(p.x, p.y, p.z);
  const basis = new Matrix4().makeBasis(v(view.right), v(view.up), v(view.forward).negate());
  camera.position.copy(v(view.position));
  camera.quaternion.setFromRotationMatrix(basis);
  const near = 10;
  const scale = near / view.focal;
  camera.projectionMatrix.makePerspective(
    -view.cx * scale,
    (width - view.cx) * scale,
    view.cy * scale,
    (view.cy - height) * scale,
    near,
    6000,
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.updateMatrixWorld();
}

function texture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d')!);
  const result = new CanvasTexture(c);
  result.colorSpace = SRGBColorSpace;
  return result;
}

function pitch(profile: TableProfile, {surface, style}: TableAppearance) {
  const {length: L, width: W} = profile;
  return texture(1536, 1024, (ctx) => {
    ctx.scale(1536 / L, 1024 / W);
    ctx.fillStyle = surface;
    ctx.fillRect(0, 0, L, W);
    for (const {color, points} of fieldInlays(profile, style)) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const p of points) ctx.lineTo(p.x, W - p.y);
      ctx.fill();
    }
    const light = ctx.createRadialGradient(L * 0.44, W * 0.44, 0, L * 0.44, W * 0.44, L * 0.62);
    light.addColorStop(0, '#ffffff0d');
    light.addColorStop(1, '#00170d25');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, L, W);
    ctx.fillStyle = ctx.strokeStyle = '#f4f3e8';
    ctx.lineWidth = profile.markingWidth;
    for (const marking of profile.markings) {
      ctx.beginPath();
      for (const p of markingPath(marking)) ctx.lineTo(p.x, W - p.y);
      if (marking.kind === 'dot') ctx.fill();
      else ctx.stroke();
    }
    for (const rod of profile.rods) {
      const x = rod.x + 14;
      const shadow = ctx.createLinearGradient(x - 23, 0, x + 23, 0);
      shadow.addColorStop(0, '#06141800');
      shadow.addColorStop(0.5, '#06141825');
      shadow.addColorStop(1, '#06141800');
      ctx.fillStyle = shadow;
      ctx.fillRect(x - 23, 0, 46, W);
    }
    for (const side of [0, 1]) {
      const x = side * L,
        y = side * W,
        sign = side ? -1 : 1;
      for (const gradient of [
        ctx.createLinearGradient(x, 0, x + sign * 48, 0),
        ctx.createLinearGradient(0, y, 0, y + sign * 48),
      ]) {
        gradient.addColorStop(0, '#00121960');
        gradient.addColorStop(1, '#00121900');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, L, W);
      }
    }
  });
}

/** Long grain and growth rings. A luminance map keeps the user-selected wood tint editable. */
function veneer() {
  return texture(1024, 256, (ctx) => {
    const pixels = ctx.createImageData(1024, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 1024; x++) {
        const i = 4 * (y * 1024 + x);
        const edge = y + Math.sin(x * 0.009 + y * 0.04) * 2 + Math.cos(x * 0.023 + y * 0.05);
        const grain = Math.sin(edge * 1.17) + Math.sin(edge * 2.7) * 0.5 + Math.cos(edge * 0.18);
        const value = 226 + grain * 11 + Math.sin(x * 5.7 + y * 21.6) * 7;
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
        pixels.data[i + 3] = 255;
      }
    ctx.putImageData(pixels, 0, 0);
  });
}

/** Two long studio lights, reflected along the polished shafts. */
function chromeReflections() {
  const strip = texture(128, 128, (ctx) => {
    ctx.fillStyle = '#414d59';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#a5b1b8';
    ctx.fillRect(0, 18, 128, 85);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 22, 128, 28);
    ctx.fillRect(0, 81, 128, 9);
  });
  const result = new CubeTexture(Array(6).fill(strip.image));
  result.colorSpace = SRGBColorSpace;
  result.needsUpdate = true;
  return result;
}

const white = {r: 250, g: 250, b: 245};
const uncertain = new Color(0x98a6ae);
const plastic = () => new MeshPhongMaterial({shininess: 42, specular: 0x303030});

export class ThreeTable {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly lens = new PerspectiveCamera();
  private view?: Camera;
  private readonly grain = veneer();
  private readonly wood = new MeshPhongMaterial({shininess: 20});
  private readonly accent = new MeshPhongMaterial({shininess: 25});
  private readonly materials: Materials;
  private readonly model = new Group();
  private style?: TableStyle;
  private readonly trim = new MeshPhongMaterial({shininess: 28});
  private readonly field = new MeshBasicMaterial();
  private surfaceColor?: string;
  private readonly team = {home: plastic(), away: plastic()};
  private readonly rods: {assembly: Group; paint: MeshPhongMaterial; shadows: Mesh[]}[] = [];
  private readonly counters: {team: Team; bead: Mesh; index: number}[] = [];
  private readonly ball: Mesh;
  private readonly ballShadow: Mesh;
  private readonly ballMaterial = new MeshPhongMaterial({
    shininess: 20,
    specular: 0x222222,
    transparent: true,
  });
  private readonly contact = new MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    map: texture(64, 64, (ctx) => {
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, '#000915ae');
      g.addColorStop(1, '#00091500');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }),
  });
  private readonly reflection = chromeReflections();
  private readonly background = texture(768, 512, (ctx) => {
    const g = ctx.createRadialGradient(384, 220, 10, 384, 220, 460);
    g.addColorStop(0, '#364552');
    g.addColorStop(1, '#0b1118');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 768, 512);
  });

  constructor(
    private readonly profile: TableProfile,
    readonly canvas: HTMLCanvasElement,
    context: WebGL2RenderingContext,
    appearance: TableAppearance,
  ) {
    this.renderer = new WebGLRenderer({canvas, context, antialias: true, alpha: false});
    const {
      length: L,
      width: W,
      ballDiameter: d,
      cabinet: {goalBoxDepth: depth, wallHeight: H},
    } = profile;
    const scene = this.scene;
    scene.background = this.background;
    const key = new DirectionalLight(0xfffaf2, 1.85);
    key.position.set(-500, -580, 1500);
    const rim = new DirectionalLight(0xd0e5ff, 1.2);
    rim.position.set(550, 900, 520);
    const hemi = new HemisphereLight(0xffffff, 0x93999f, 1.73);
    hemi.position.set(0, 0, 1);
    scene.add(key, rim, hemi);
    this.materials = {
      accent: this.accent,
      trim: this.trim,
      wood: this.wood,
      team: this.team,
      glazing: new MeshPhongMaterial({
        color: 0xbadfeb,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
      }),
      liner: new MeshPhongMaterial({color: 0xd9dfda, shininess: 10}),
      steel: new MeshPhongMaterial({
        color: 0xdfe7ea,
        specular: 0xdbedff,
        shininess: 90,
        envMap: this.reflection,
        reflectivity: 0.85,
      }),
      rubber: new MeshPhongMaterial({color: 0x212730, shininess: 18}),
      dark: new MeshPhongMaterial({color: 0x080c10, shininess: 4}),
      // Cool lining keeps even a black keeper visible in the recess.
      goal: new MeshPhongMaterial({color: 0x425969, shininess: 6}),
    };
    scene.add(this.model);
    const field = new Mesh(new PlaneGeometry(L, W), this.field);
    field.position.set(L / 2, W / 2, 0.2);
    scene.add(field);
    const shadowPlane = new PlaneGeometry(1, 1);
    const shadow = () => {
      const mesh = new Mesh(shadowPlane, this.contact);
      scene.add(mesh);
      return mesh;
    };
    for (const rod of profile.rods) {
      const paint = plastic();
      const assembly = new Group();
      scene.add(assembly);
      this.rods.push({assembly, paint, shadows: rod.figures.map(shadow)});
    }
    this.setAppearance(appearance);
    const beadShape = new CylinderGeometry(12, 12, 16, 12);
    for (const team of ['home', 'away'] as const) {
      const offset = depth * counterDepth(profile);
      const x = team === 'home' ? -offset : L + offset;
      for (let index = 0; index < 10; index++) {
        const bead = new Mesh(beadShape, index % 5 === 4 ? this.materials.liner : this.team[team]);
        bead.position.set(x, W / 2, H + 18);
        scene.add(bead);
        this.counters.push({team, bead, index});
      }
    }
    this.ball = new Mesh(new SphereGeometry(d / 2, 24, 16), this.ballMaterial);
    scene.add(this.ball);
    this.ballShadow = shadow();
    this.ballShadow.scale.set(d * 1.7, d * 1.7, 1);
  }

  setAppearance(appearance: TableAppearance): void {
    if (this.style !== appearance.style) {
      this.style = appearance.style;
      this.surfaceColor = undefined;
      this.wood.map = this.style === 'classic' ? this.grain : null;
      this.wood.needsUpdate = true;
      this.accent.color.set(TABLE_ACCENTS[this.style]);
      // Replace only style-dependent geometry. Share materials, renderer, shadows and camera.
      const replace = (group: Group, geometry: Group) => {
        group.traverse((object) => {
          if (object instanceof Mesh) object.geometry.dispose();
        });
        group.clear().add(geometry);
      };
      replace(this.model, cabinet(this.profile, this.materials, this.style));
      for (const rod of this.profile.rods) {
        const {assembly, paint} = this.rods[rod.index]!;
        replace(assembly, playingRod(this.profile, rod, this.materials, paint, this.style));
      }
    }
    this.wood.color.set(appearance.wood);
    this.trim.color.set(appearance.trim);
    if (this.surfaceColor === appearance.surface) return;
    this.surfaceColor = appearance.surface;
    this.field.map?.dispose();
    this.field.map = pitch(this.profile, appearance);
  }

  draw(
    view: Camera,
    pose: TablePose,
    colors: Record<Team, Rgb>,
    ballColor = white,
    goals?: Record<Team, number>,
  ): void {
    if (view !== this.view) {
      this.view = view;
      syncCamera(view, this.lens, this.canvas.width, this.canvas.height);
    }
    this.team.home.color.set(toCss(colors.home));
    this.team.away.color.set(toCss(colors.away));
    const {profile} = this;
    for (const rod of profile.rods) {
      const i = rod.index;
      const {assembly, paint, shadows} = this.rods[i]!;
      const angle = pose.tilts?.[i] ?? tilt(rod, pose.raised[i]!, pose.raisedForward?.[i]);
      assembly.position.set(rod.x, pose.offsets[i]!, profile.rodHeight);
      assembly.rotation.y = (angle * Math.PI) / 2;
      paint.color.copy(this.team[rod.team].color);
      if (pose.unknown?.includes(i)) paint.color.lerp(uncertain, 0.45);
      for (const [k, shadow] of shadows.entries()) {
        shadow.position.set(rod.x + 5 - angle * 13, rod.figures[k]! + pose.offsets[i]! - 4, 1);
        shadow.scale.set(65 + Math.abs(angle) * 105, 55, 1);
      }
    }
    for (const {team, bead, index} of this.counters) {
      const shift = goals ? (index < goals[team] ? -26 : 26) : 0;
      bead.visible = !!goals || this.style === 'garlando' || this.style === 'tornado';
      const finish = beadFinish(this.style!, index);
      bead.material = finish === 'team' ? this.team[team] : this.materials[finish];
      bead.position.y =
        profile.width / 2 + (team === 'home' ? -1 : 1) * ((index - 4.5) * 18 + shift);
    }
    this.ball.visible = this.ballShadow.visible = !!pose.ball;
    if (pose.ball) {
      this.ballMaterial.color.set(toCss(ballColor));
      this.ballMaterial.opacity = pose.estimated ? 0.5 : 1;
      const {x, y} = pose.ball;
      this.ball.position.set(x, y, profile.ballDiameter / 2);
      this.ballShadow.position.set(x + 4, y - 4, 1.2);
    }
    this.renderer.render(this.scene, this.lens);
  }

  dispose(): void {
    const materials = new Set<Material>([this.accent]);
    const textures = new Set<Texture>([this.reflection, this.background, this.grain]);
    this.scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.geometry.dispose();
        materials.add(obj.material);
      }
    });
    for (const material of materials) {
      if (material instanceof MeshPhongMaterial || material instanceof MeshBasicMaterial) {
        if (material.map) textures.add(material.map);
      }
      material.dispose();
    }
    for (const texture of textures) texture.dispose();
    const context = this.renderer.getContext();
    this.renderer.dispose();
    if (!context.isContextLost()) this.renderer.forceContextLoss();
  }
}
