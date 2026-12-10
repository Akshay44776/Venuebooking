'use client';

import { useEffect, useRef } from 'react';
import { useSiteAsset } from '@/components/assets';
import { useEffectsBudget, useInView, usePageVisible } from '@/lib/effects';
import { cn } from '@/lib/utils';

const VERTEX_SHADER = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Domain-warped fbm noise aurora ribbons in midnight #070B1F, gold #D4A64A, and emerald #2FBF8F.
const FRAGMENT_SHADER = `
precision mediump float;
uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uMouse;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amp * noise(p);
    p *= 2.02;
    amp *= 0.5;
  }
  return value;
}

void main() {
  vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
  vec2 p = (uv - 0.5) * vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
  p += (uMouse - 0.5) * 0.12;

  float t = uTime * 0.14;
  vec2 q = vec2(fbm(p * 1.4 + vec2(0.0, t)), fbm(p * 1.4 + vec2(5.2, -t * 0.8)));
  vec2 r = vec2(fbm(p * 1.8 + 1.5 * q + vec2(1.7, 9.2) + 0.12 * t), fbm(p * 1.8 + 1.5 * q + vec2(8.3, 2.8) - 0.1 * t));
  float f = fbm(p * 1.5 + r);

  float ribbon = smoothstep(0.32, 0.86, f);
  float emeraldBand = smoothstep(0.55, 0.92, fbm(p * 2.1 - r + t * 0.6));

  vec3 midnight = vec3(0.027, 0.043, 0.122);
  vec3 gold = vec3(0.831, 0.651, 0.290);
  vec3 emerald = vec3(0.184, 0.749, 0.561);

  vec3 col = midnight;
  col = mix(col, gold, ribbon * 0.22);
  col = mix(col, emerald, emeraldBand * 0.12);

  gl_FragColor = vec4(col, 1.0);
}
`;

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  if (typeof gl.createShader !== 'function') return null;
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * S16 - AuroraBackground shader.
 * Renders a half-resolution 30fps WebGL fbm ribbon shader on tier 'full' (paused offscreen),
 * and falls back cleanly to slot I1 video / CSS radial gradients on 'lite' and 'static'.
 */
export function AuroraBackground({ className }: { className?: string }) {
  const budget = useEffectsBudget();
  const visible = usePageVisible();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inView = useInView(containerRef);
  const mouseRef = useRef<[number, number]>([0.5, 0.5]);
  const { entry: slotI1 } = useSiteAsset('I1');

  useEffect(() => {
    if (budget !== 'full') return;
    const onMove = (e: PointerEvent) => {
      mouseRef.current = [e.clientX / Math.max(window.innerWidth, 1), 1 - e.clientY / Math.max(window.innerHeight, 1)];
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [budget]);

  useEffect(() => {
    if (budget !== 'full' || !visible || !inView) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
    if (!gl) return;

    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return;
    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(program, 'uResolution');
    const uTime = gl.getUniformLocation(program, 'uTime');
    const uMouse = gl.getUniformLocation(program, 'uMouse');

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      // Half resolution keeps fragment cost tiny while preserving soft ribbon glow.
      canvas.width = Math.max(160, Math.floor(rect.width * 0.5));
      canvas.height = Math.max(120, Math.floor(rect.height * 0.5));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    let raf = 0;
    let lastDraw = 0;
    const start = performance.now();
    const frameInterval = 1000 / 30;
    const activateProgram = gl.useProgram.bind(gl);

    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      if (now - lastDraw < frameInterval) return;
      lastDraw = now;

      activateProgram(program);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, (now - start) / 1000);
      gl.uniform2f(uMouse, mouseRef.current[0], mouseRef.current[1]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      gl.deleteBuffer(buf);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [budget, visible, inView]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-aurora-tier={budget}
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden bg-[#070B1F]',
        className,
      )}
    >
      {/* Always present low-contrast radial aurora base */}
      <div
        className={cn(
          'absolute inset-0 bg-[radial-gradient(80%_60%_at_20%_25%,rgba(212,166,74,0.18),transparent_70%),radial-gradient(70%_55%_at_80%_75%,rgba(47,191,143,0.14),transparent_70%)]',
          budget === 'lite' && 'animate-pulse',
        )}
      />

      {budget === 'lite' && slotI1?.url && (
        <video
          src={slotI1.url}
          autoPlay
          loop
          muted
          playsInline
          className="absolute inset-0 h-full w-full object-cover opacity-35"
        />
      )}

      {budget === 'full' && (
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      )}

      {/* Subtle scrim so foreground text always clears WCAG 2.2 AA contrast */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_25%,rgba(7,11,31,0.55)_100%)]" />
    </div>
  );
}
