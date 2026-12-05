import * as THREE from "three";
import type { SeasonConfig } from "@/domain/seasons/config";

/** Mutable, per-frame blended environment values. Read by scene parts inside useFrame. */
export class BlendedEnvironment {
  skyTop = new THREE.Color();
  skyBottom = new THREE.Color();
  fog = new THREE.Color();
  ground = new THREE.Color();
  ambientColor = new THREE.Color();
  ambientIntensity = 0;
  sunColor = new THREE.Color();
  sunIntensity = 0;
  sunPosition = new THREE.Vector3();
  lampColor = new THREE.Color();
  lampIntensity = 0;
  exterior = 0;
  wind = 0;
  flowers = 0;
  stream = 0;
  butterflies = 0;
  birds = 0;
  foliage: THREE.Color[] = [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()];
  /** Extra sky brightness from lightning, 0..peak. */
  flash = 0;
  /** Cross-fade weight of the target season, 0..1. */
  t = 1;

  private static tmpA = new THREE.Color();
  private static tmpB = new THREE.Color();

  update(from: SeasonConfig, to: SeasonConfig, t: number, calm: boolean) {
    const k = THREE.MathUtils.smootherstep(t, 0, 1);
    this.t = k;
    const lc = (out: THREE.Color, a: string, b: string) => {
      BlendedEnvironment.tmpA.set(a);
      BlendedEnvironment.tmpB.set(b);
      out.lerpColors(BlendedEnvironment.tmpA, BlendedEnvironment.tmpB, k);
    };
    const ln = (a: number, b: number) => a + (b - a) * k;

    lc(this.skyTop, from.palette.skyTop, to.palette.skyTop);
    lc(this.skyBottom, from.palette.skyBottom, to.palette.skyBottom);
    lc(this.fog, from.palette.fog, to.palette.fog);
    lc(this.ground, from.palette.ground, to.palette.ground);
    lc(this.ambientColor, from.lighting.ambient.color, to.lighting.ambient.color);
    this.ambientIntensity = ln(from.lighting.ambient.intensity, to.lighting.ambient.intensity);
    lc(this.sunColor, from.lighting.sun.color, to.lighting.sun.color);
    this.sunIntensity = ln(from.lighting.sun.intensity, to.lighting.sun.intensity);
    this.sunPosition.set(
      ln(from.lighting.sun.position[0], to.lighting.sun.position[0]),
      ln(from.lighting.sun.position[1], to.lighting.sun.position[1]),
      ln(from.lighting.sun.position[2], to.lighting.sun.position[2]),
    );
    lc(this.lampColor, from.lighting.lamps.color, to.lighting.lamps.color);
    this.lampIntensity = ln(from.lighting.lamps.intensity, to.lighting.lamps.intensity);
    this.exterior = ln(from.lighting.exterior, to.lighting.exterior);
    this.wind = calm ? 0.05 : ln(from.weather.wind, to.weather.wind);
    this.flowers = ln(from.life.flowers ? 1 : 0, to.life.flowers ? 1 : 0);
    this.stream = ln(from.life.stream ? 1 : 0, to.life.stream ? 1 : 0);
    this.butterflies = calm ? 0 : ln(from.life.butterflies, to.life.butterflies);
    this.birds = calm ? 0 : ln(from.life.birds, to.life.birds);
    for (let i = 0; i < this.foliage.length; i++) {
      const a = from.palette.foliage[i % from.palette.foliage.length];
      const b = to.palette.foliage[i % to.palette.foliage.length];
      lc(this.foliage[i], a, b);
    }
  }
}
