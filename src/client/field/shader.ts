import { FIELD } from '../../shared/field';

/**
 * The colour field as a WebGL2 fragment shader. Same maths as `shared/field.ts` (OKLCH, x = hue,
 * y = lightness from L_TOP down to L_BOTTOM, chroma = K · Cmax by a 16-step bisection), so the
 * pixel under a finger is the colour the server scores.
 */

export const VERTEX = `#version 300 es
in vec2 p;
out vec2 uv;
void main() {
  uv = p * 0.5 + 0.5;
  uv.y = 1.0 - uv.y;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

export const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
uniform float uHue0;
uniform float uLTop;
uniform float uLBottom;
uniform float uK;

vec3 lab2lin(vec3 c) {
  float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s_ = c.x - 0.0894841775 * c.y - 1.291485548 * c.z;
  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;
  return vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  );
}

bool inGamut(float L, float C, float h) {
  vec3 r = lab2lin(vec3(L, C * cos(h), C * sin(h)));
  return all(greaterThanEqual(r, vec3(-1e-4))) && all(lessThanEqual(r, vec3(1.0001)));
}

float encode(float c) {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

void main() {
  float h = radians(mod(uHue0 + 360.0 * fract(uv.x), 360.0));
  float L = uLTop - uv.y * (uLTop - uLBottom);
  float lo = 0.0;
  float hi = 0.4;
  for (int i = 0; i < 16; i++) {
    float mid = (lo + hi) * 0.5;
    if (inGamut(L, mid, h)) lo = mid; else hi = mid;
  }
  vec3 rgb = lab2lin(vec3(L, uK * lo * cos(h), uK * lo * sin(h)));
  o = vec4(encode(clamp(rgb.r, 0.0, 1.0)), encode(clamp(rgb.g, 0.0, 1.0)), encode(clamp(rgb.b, 0.0, 1.0)), 1.0);
}`;

/** Uniform values, straight from the shared FIELD constants. */
export const UNIFORMS = {
  uHue0: FIELD.HUE0,
  uLTop: FIELD.L_TOP,
  uLBottom: FIELD.L_BOTTOM,
  uK: FIELD.K,
} as const;
