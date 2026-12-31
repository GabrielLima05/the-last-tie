import {
  Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping,
  UnsignedByteType, Vector3, type Material, type WebGLProgramParametersWithUniforms,
} from 'three';
import { SUN_DIRECTION } from '../core/Config';
import { fbm } from '../core/MathUtils';

/** Uniforms compartilhados por todos os materiais do mundo; a Atmosphere os anima. */
export interface WorldUniforms {
  uTime: { value: number };
  uSunDir: { value: Vector3 };
  uSunColor: { value: Color };
  uSunGlow: { value: Color };
  uHorizon: { value: Color };
  uZenith: { value: Color };
  uCloudLight: { value: Color };
  uCloudDark: { value: Color };
  uCloudCover: { value: number };
  uFogDensity: { value: number };
  uGrassA: { value: Color };
  uGrassB: { value: Color };
  uFoliage: { value: Color };
  uAmbient: { value: number };
  uPlayer: { value: Vector3 };
  uNoise: { value: DataTexture };
}

export function createWorldUniforms(): WorldUniforms {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new Vector3(...SUN_DIRECTION).normalize() },
    uSunColor: { value: new Color() },
    uSunGlow: { value: new Color() },
    uHorizon: { value: new Color() },
    uZenith: { value: new Color() },
    uCloudLight: { value: new Color() },
    uCloudDark: { value: new Color() },
    uCloudCover: { value: 0.5 },
    uFogDensity: { value: 0.003 },
    uGrassA: { value: new Color() },
    uGrassB: { value: new Color() },
    uFoliage: { value: new Color() },
    uAmbient: { value: 1 },
    uPlayer: { value: new Vector3() },
    uNoise: { value: createNoiseTexture() },
  };
}

/** R: fbm largo, G: fbm fino, B: cristas, A: segundo fbm. Repete sem emenda. */
function createNoiseTexture(): DataTexture {
  const n = 256;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      const u = x / n;
      const v = y / n;
      const ridge = 1 - Math.abs(fbm(u * 6, v * 6, 4, 77, 6) * 2 - 1);
      data[i] = 255 * fbm(u * 4, v * 4, 6, 11, 4);
      data[i + 1] = 255 * fbm(u * 24, v * 24, 3, 43, 24);
      data[i + 2] = 255 * ridge;
      data[i + 3] = 255 * fbm(u * 5, v * 5, 5, 101, 5);
    }
  }
  const tex = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Neblina por distância e altura, tingida pelo sol; a mesma cor do horizonte do céu. */
export const FOG_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunGlow;
uniform vec3 uHorizon;
uniform float uFogDensity;
vec3 hazeColor(vec3 dir) {
  float s = pow(max(dot(dir, uSunDir), 0.0), 4.0);
  return mix(uHorizon, uSunGlow, s * 0.8);
}
vec3 applyHaze(vec3 color, vec3 worldPos) {
  vec3 d = worldPos - cameraPosition;
  float dist = length(d);
  float low = exp(-max(worldPos.y - 4.0, 0.0) * 0.02);
  float f = 1.0 - exp(-pow(dist * uFogDensity, 1.6));
  f *= 0.62 + 0.38 * low;
  float ring = smoothstep(505.0, 600.0, length(worldPos.xz)) * smoothstep(20.0, 160.0, dist);
  f = max(f, ring * (0.35 + 0.45 * low));
  return mix(color, hazeColor(d / max(dist, 0.001)), clamp(f, 0.0, 1.0));
}`;

export interface MaterialPatch {
  /** Identifica o programa no cache do renderer. */
  readonly key: string;
  readonly vertexHead?: string;
  /** Executado depois de begin_vertex; pode alterar 'transformed'. */
  readonly vertexBody?: string;
  readonly fragmentHead?: string;
  /** Executado depois de color_fragment; pode alterar 'diffuseColor'. */
  readonly fragmentColor?: string;
  /** Executado depois de normal_fragment_maps; pode alterar 'normal'. */
  readonly fragmentNormal?: string;
  /** Executado sobre gl_FragColor antes da neblina. */
  readonly fragmentFinal?: string;
  readonly uniforms?: Record<string, { value: unknown }>;
}

/** Acrescenta a neblina do mundo (e trechos opcionais) a um material padrão do Three. */
export function withWorld<T extends Material>(material: T, uniforms: WorldUniforms, patch: MaterialPatch = { key: 'base' }): T {
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms, patch.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vWorldPos;
uniform float uTime;
${patch.vertexHead ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
${patch.vertexBody ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vec4 hazePos = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  hazePos = instanceMatrix * hazePos;
#endif
vWorldPos = (modelMatrix * hazePos).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWorldPos;
${FOG_GLSL}
${patch.fragmentHead ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
${patch.fragmentColor ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
${patch.fragmentNormal ?? ''}`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
${patch.fragmentFinal ?? ''}
gl_FragColor.rgb = applyHaze(gl_FragColor.rgb, vWorldPos);`);
  };
  material.customProgramCacheKey = () => `nimian-${patch.key}`;
  return material;
}
