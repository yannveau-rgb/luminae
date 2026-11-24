'use client';

/**
 * Orbe de verre WebGL (passe unique, corps translucide + bord réfractif + caustiques).
 *
 * - Palette par défaut : « Émeraude » (vert lumineux signature Luminae).
 * - Palette « alert » : rouge corail vivant lorsqu'il y a des messages à traiter,
 *   avec transition chromatique fluide (lerp) et impulsion lumineuse automatique.
 * - Plafonné à 60 fps, mis en pause automatiquement hors écran ou onglet masqué,
 *   compatible `prefers-reduced-motion` avec repli Canvas 2D sans WebGL.
 */

import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

export type OrbTone = 'emerald' | 'alert' | 'ocean' | 'amethyst' | 'solar';

type Vec3 = [number, number, number];
type Palette = {
  deep: Vec3;
  sapphire: Vec3;
  electric: Vec3;
  cyan: Vec3;
  core: Vec3;
};

const PALETTES: Record<OrbTone, Palette> = {
  emerald: {
    deep: [0.015, 0.125, 0.115],
    sapphire: [0.03, 0.34, 0.265],
    electric: [0.08, 0.78, 0.56],
    cyan: [0.48, 0.97, 0.81],
    core: [0.93, 1, 0.975]
  },
  alert: {
    deep: [0.22, 0.02, 0.035],
    sapphire: [0.56, 0.055, 0.09],
    electric: [0.96, 0.18, 0.22],
    cyan: [1.0, 0.52, 0.46],
    core: [1.0, 0.94, 0.93]
  },
  ocean: {
    deep: [0.02, 0.063, 0.18],
    sapphire: [0.043, 0.165, 0.471],
    electric: [0.165, 0.498, 1],
    cyan: [0.486, 0.831, 1],
    core: [0.933, 0.976, 1]
  },
  amethyst: {
    deep: [0.09, 0.025, 0.18],
    sapphire: [0.24, 0.075, 0.48],
    electric: [0.62, 0.25, 0.98],
    cyan: [0.86, 0.62, 1],
    core: [0.985, 0.945, 1]
  },
  solar: {
    deep: [0.18, 0.04, 0.015],
    sapphire: [0.48, 0.14, 0.03],
    electric: [0.98, 0.44, 0.1],
    cyan: [1, 0.8, 0.38],
    core: [1, 0.98, 0.91]
  }
};

const KEYS: (keyof Palette)[] = ['deep', 'sapphire', 'electric', 'cyan', 'core'];

const VS = `attribute vec2 a;varying vec2 vUv;void main(){vUv=a;gl_Position=vec4(a,0.,1.);}`;

const FS = `
precision highp float;
varying vec2 vUv;
uniform float uTime,uGlow,uPart,uEnergy,uPulse,uPx;
uniform vec2 uMouse;
uniform vec3 uDeep,uSap,uElec,uCyan,uCore;
const float PI=3.14159265,TAU=6.2831853;

float h11(float n){return fract(sin(n*12.9898)*43758.5453);}
vec3  h13(float n){return fract(sin(vec3(n*12.9898,n*78.233+1.7,n*37.719+4.1))*43758.5453);}
mat2  rot(float a){float s=sin(a),c=cos(a);return mat2(c,-s,s,c);}

float dashes(float a,float r,float t,float M,float thr,float sp,float sl,float sw,float seed){
  float cell=floor((a+PI)/TAU*M);
  vec3 h=h13(cell+seed);
  float act=step(thr,h11(cell*1.37+seed));
  float ca=(cell+.2+.6*h.x)/M*TAU-PI;
  float da=(a-ca)*r;
  float acc=0.;
  for(int k=0;k<2;k++){
    float rp=.2+.75*fract(h.y+float(k)*.5+t*sp*(.6+h.z*.8));
    float dr=(r-rp)/(sl*(.5+r));
    float life=smoothstep(.2,.4,rp)*(1.-smoothstep(.8,.95,rp));
    float s=exp(-(dr*dr+da*da/(sw*sw*(.3+r*r*2.))));
    acc+=s*life*(.6+.4*sin(t*(1.5+2.*h.z)+h.x*30.+float(k)*2.));
  }
  return acc*act;
}
float dots(vec2 q,float t,float scale,float sharp,float thr,float seed,float spin){
  vec2 g=rot(t*spin)*q*scale;
  vec2 c=floor(g);
  vec3 h=h13(c.x*17.1+c.y*31.7+seed);
  if(h.z<thr) return 0.;
  vec2 pos=c+.25+.5*h.xy+.12*vec2(sin(t*(.5+h.x)+h.y*6.28),cos(t*(.4+h.y)+h.x*6.28));
  vec2 d=g-pos;
  return exp(-dot(d,d)*sharp)*(.4+.6*sin(t*(1.5+3.*h.x)+h.y*20.)*.5+.3);
}
float blob(vec2 q,float ang,float r0,float al,float pe){
  vec2 u=vec2(cos(ang),sin(ang));
  vec2 d=q-u*r0; float x=dot(d,u); vec2 y=d-x*u;
  return exp(-(x*x*al+dot(y,y)*pe));
}
float rimMod(float a,float t){
  float v=sin(a*2.+t*.31)+.8*sin(a*3.-t*.23+1.3)+.6*sin(a*5.+t*.17+2.1);
  return smoothstep(-.3,2.0,v);
}

void main(){
  vec2 p=vUv; float R=length(p);
  float mask=1.-smoothstep(1.-1.5*uPx,1.,R);
  if(mask<=0.){gl_FragColor=vec4(0.);return;}
  float z=sqrt(max(0.,1.-R*R));
  float t=uTime;
  float A=atan(p.y,p.x+1e-5);

  vec2 q=p*(1.+.55*R*R*R)-uMouse*.10*(.35+.65*z);
  float r=length(q);
  float a=atan(q.y,q.x+1e-5);

  vec3 body=mix(uSap,uElec,.3)*.7+uCore*.07;
  vec3 col=body*(.78+.3*R*R);
  col*=1.-.1*exp(-pow((R-.78)/.1,2.));

  float w=a*9.+1.2*sin(a*3.+t*.3)+.7*sin(r*5.-t*.4)+t*.15;
  float pet=.5+.5*sin(w);
  col*=1.+.16*(pet-.5)*smoothstep(.12,.5,r);
  col+=uCyan*pow(pet,14.)*.12*smoothstep(.25,.6,r);

  float fl1=.65+.35*sin(t*.7), fl2=.65+.35*sin(t*.55+2.), fl3=.65+.35*sin(t*.63+4.);
  float b=fl1*blob(q,t*.17+.4,.66,13.,100.)
         +fl2*blob(q,2.4-t*.12,.55,14.,115.)
         +fl3*blob(q,4.3+t*.09,.72,11.,90.)
         +.7*blob(q,5.6-t*.14,.40,16.,130.);
  col+=uCyan*b*.85+uCore*b*b*.7;

  float cl=exp(-r*r*8.);
  col+=uCyan*dots(q+uMouse*.03,t,9.,16.,.5,3.,.05)*cl*1.2;
  col+=uCore*dots(q+uMouse*.05,t,15.,34.,.6,9.,-.07)*cl*1.0;
  col+=uCore*exp(-r*r*500.)*(.7+.3*sin(t*3.))+uCyan*exp(-r*r*45.)*.28;

  if(uPart>.01){
    float pm=uPart*(1.+uEnergy*.5)*smoothstep(0.,.3,z);
    col+=mix(uCyan,uCore,.7)*dashes(a,r,t,23.,.72,.07,.075,.011,27.)*1.4*pm;
    col+=uCyan*dashes(a,r,t,15.,.7,.04,.09,.03,11.)*.45*pm;
  }

  float rm=rimMod(A,t);
  float rb=smoothstep(.78,.96,R)*(1.-smoothstep(.99,1.,R));
  col+=(uElec*.3+uCyan*.6*rm)*rb*rb*(.3+1.5*rm);
  col+=uCore*pow(rm,4.)*rb*rb*1.1;
  col+=mix(uCyan,uCore,.25)*exp(-pow((R-.978)/.014,2.))*(.15+.6*rm);
  col+=uCyan*exp(-pow((R-.865)/.012,2.))*.2*(.4+rm);
  col+=uElec*pow(1.-z,3.)*.35;

  col+=uCyan*exp(-pow((R-(.1+.9*(1.-uPulse)))*14.,2.))*uPulse*.8;

  col*=uGlow*(1.+uEnergy*.3);
  col=(col*(2.51*col+.03))/(col*(2.43*col+.59)+.14);
  col+=(h11(dot(gl_FragCoord.xy,vec2(1.,57.)))-.5)/255.;
  gl_FragColor=vec4(clamp(col,0.,1.)*mask,mask);
}`;

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function GlassOrb({
  size = 40,
  tone = 'emerald',
  speed = 1,
  glow = 1,
  particles = 1,
  pulseKey,
  className
}: {
  size?: number;
  tone?: OrbTone;
  speed?: number;
  glow?: number;
  particles?: number;
  /** Incrémenter pour déclencher une impulsion lumineuse (ex. nouveau message). */
  pulseKey?: number;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const haloRef = useRef<HTMLSpanElement | null>(null);

  const stateRef = useRef({
    tone,
    speed,
    glow,
    particles,
    time: 0,
    energy: 0,
    pulse: 0,
    hover: false,
    press: false,
    mx: 0,
    my: 0,
    sx: 0,
    sy: 0,
    settled: true,
    colors: {
      deep: [...PALETTES[tone].deep] as Vec3,
      sapphire: [...PALETTES[tone].sapphire] as Vec3,
      electric: [...PALETTES[tone].electric] as Vec3,
      cyan: [...PALETTES[tone].cyan] as Vec3,
      core: [...PALETTES[tone].core] as Vec3
    }
  });

  // Synchronisation réactive de la palette, vitesse et impulsion
  const prevToneRef = useRef(tone);
  const prevPulseKeyRef = useRef(pulseKey);

  useEffect(() => {
    const s = stateRef.current;
    s.speed = speed;
    s.glow = glow;
    s.particles = particles;
    if (prevToneRef.current !== tone) {
      prevToneRef.current = tone;
      s.tone = tone;
      s.settled = false;
      s.pulse = Math.max(s.pulse, 0.9);
    }
    if (pulseKey !== undefined && prevPulseKeyRef.current !== pulseKey) {
      prevPulseKeyRef.current = pulseKey;
      s.pulse = Math.max(s.pulse, 0.85);
    }
  }, [tone, speed, glow, particles, pulseKey]);

  useEffect(() => {
    const cv = canvasRef.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;

    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let gl: WebGLRenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let buffer: WebGLBuffer | null = null;
    const U: Record<string, WebGLUniformLocation | null> = {};
    let mode: 'webgl' | '2d' | 'none' = 'none';
    let raf = 0;
    let last = 0;
    let visible = !document.hidden;
    let inView = true;

    const compileShader = (ctx: WebGLRenderingContext, type: number, src: string) => {
      const sh = ctx.createShader(type);
      if (!sh) return null;
      ctx.shaderSource(sh, src);
      ctx.compileShader(sh);
      if (!ctx.getShaderParameter(sh, ctx.COMPILE_STATUS)) {
        ctx.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const setupGL = (): boolean => {
      const ctx = cv.getContext('webgl', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance'
      });
      if (!ctx) return false;
      const vs = compileShader(ctx, ctx.VERTEX_SHADER, VS);
      const fs = compileShader(ctx, ctx.FRAGMENT_SHADER, FS);
      if (!vs || !fs) return false;
      const pg = ctx.createProgram();
      if (!pg) return false;
      ctx.attachShader(pg, vs);
      ctx.attachShader(pg, fs);
      ctx.linkProgram(pg);
      ctx.deleteShader(vs);
      ctx.deleteShader(fs);
      if (!ctx.getProgramParameter(pg, ctx.LINK_STATUS)) {
        ctx.deleteProgram(pg);
        return false;
      }
      ctx.useProgram(pg);
      const buf = ctx.createBuffer();
      ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
      ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), ctx.STATIC_DRAW);
      const loc = ctx.getAttribLocation(pg, 'a');
      ctx.enableVertexAttribArray(loc);
      ctx.vertexAttribPointer(loc, 2, ctx.FLOAT, false, 0, 0);

      for (const name of [
        'uTime',
        'uGlow',
        'uPart',
        'uEnergy',
        'uPulse',
        'uPx',
        'uMouse',
        'uDeep',
        'uSap',
        'uElec',
        'uCyan',
        'uCore'
      ]) {
        U[name] = ctx.getUniformLocation(pg, name);
      }

      gl = ctx;
      program = pg;
      buffer = buf;
      return true;
    };

    const updateHalo = () => {
      const el = haloRef.current;
      if (!el) return;
      const c = stateRef.current.colors;
      const cyanRgb = c.cyan.map((v) => Math.round(v * 255)).join(',');
      const elecRgb = c.electric.map((v) => Math.round(v * 255)).join(',');
      el.style.background = `radial-gradient(closest-side, rgba(${cyanRgb}, .52), rgba(${elecRgb}, .22) 55%, transparent)`;
    };

    const draw2D = () => {
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const w = cv.width;
      const h = cv.height;
      const c = stateRef.current.colors;
      const rgb = (a: Vec3, o = 1) => `rgba(${a.map((v) => Math.round(v * 255)).join(',')},${o})`;
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2);
      ctx.clip();
      let g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, rgb(c.electric, 0.92));
      g.addColorStop(0.7, rgb(c.sapphire));
      g.addColorStop(1, rgb(c.cyan));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      g = ctx.createRadialGradient(w * 0.7, h * 0.72, 0, w * 0.7, h * 0.72, w * 0.25);
      g.addColorStop(0, rgb(c.core));
      g.addColorStop(1, rgb(c.core, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    };

    const draw = () => {
      const s = stateRef.current;
      if (mode === 'webgl' && gl) {
        const c = s.colors;
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(U.uTime, s.time);
        gl.uniform1f(U.uGlow, s.glow);
        gl.uniform1f(U.uPart, s.particles);
        gl.uniform1f(U.uEnergy, s.energy);
        gl.uniform1f(U.uPulse, Math.min(1, s.pulse));
        gl.uniform1f(U.uPx, 2 / Math.max(1, cv.width));
        gl.uniform2f(U.uMouse, s.sx, s.sy);
        gl.uniform3fv(U.uDeep, c.deep);
        gl.uniform3fv(U.uSap, c.sapphire);
        gl.uniform3fv(U.uElec, c.electric);
        gl.uniform3fv(U.uCyan, c.cyan);
        gl.uniform3fv(U.uCore, c.core);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      } else if (mode === '2d') {
        draw2D();
      }
    };

    const resize = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round((r.width || size) * dpr));
      const h = Math.max(1, Math.round((r.height || size) * dpr));
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      if (gl) gl.viewport(0, 0, w, h);
      draw();
    };

    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      if (last && ts - last < 15.5) return;
      const dt = last ? Math.min((ts - last) / 1000, 0.05) : 0.016;
      last = ts;

      const s = stateRef.current;
      const targetEnergy = (s.hover ? 0.5 : 0) + (s.press ? 0.45 : 0) + Math.min(s.pulse, 1.25);
      s.energy = lerp(s.energy, targetEnergy, Math.min(1, dt * 7.5));
      s.pulse = Math.max(0, s.pulse - dt * 1.3);
      s.time += dt * s.speed * (reduced ? 0.3 : 1) * (1 + s.energy * 0.65);

      const tx = s.mx + 0.25 * Math.sin(s.time * 0.4);
      const ty = s.my + 0.25 * Math.cos(s.time * 0.33);
      s.sx = lerp(s.sx, tx, Math.min(1, dt * 5));
      s.sy = lerp(s.sy, ty, Math.min(1, dt * 5));

      if (!s.settled) {
        const tg = PALETTES[s.tone];
        const k = Math.min(1, dt * 5.5);
        let diff = 0;
        for (const key of KEYS) {
          for (let i = 0; i < 3; i++) {
            const v = lerp(s.colors[key][i], tg[key][i], k);
            diff += Math.abs(v - tg[key][i]);
            s.colors[key][i] = v;
          }
        }
        updateHalo();
        if (diff < 0.002) s.settled = true;
      }

      draw();
    };

    const sync = () => {
      const run = visible && inView && mode === 'webgl';
      if (run && !raf) {
        last = 0;
        raf = requestAnimationFrame(tick);
      } else if (!run && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const onVis = () => {
      visible = !document.hidden;
      sync();
    };
    const onEnter = () => {
      stateRef.current.hover = true;
    };
    const onLeave = () => {
      stateRef.current.hover = false;
      stateRef.current.press = false;
    };
    const onDown = () => {
      stateRef.current.press = true;
      stateRef.current.pulse = Math.max(stateRef.current.pulse, 1);
    };
    const onUp = () => {
      stateRef.current.press = false;
    };
    const onMove = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      stateRef.current.mx = Math.max(-1, Math.min(1, (e.clientX - cx) / 320));
      stateRef.current.my = Math.max(-1, Math.min(1, -(e.clientY - cy) / 320));
    };
    const onLost = (e: Event) => {
      e.preventDefault();
      mode = 'none';
      sync();
    };
    const onRestored = () => {
      if (setupGL()) {
        mode = 'webgl';
        resize();
        sync();
      }
    };

    document.addEventListener('visibilitychange', onVis);
    wrap.addEventListener('pointerenter', onEnter);
    wrap.addEventListener('pointerleave', onLeave);
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointerup', onUp);
    window.addEventListener('pointermove', onMove, { passive: true });
    cv.addEventListener('webglcontextlost', onLost);
    cv.addEventListener('webglcontextrestored', onRestored);

    const io = new IntersectionObserver((entries) => {
      inView = Boolean(entries[0]?.isIntersecting);
      sync();
    });
    io.observe(cv);

    const ro = new ResizeObserver(resize);
    ro.observe(cv);

    try {
      mode = setupGL() ? 'webgl' : '2d';
    } catch {
      mode = '2d';
    }
    updateHalo();
    resize();
    sync();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      wrap.removeEventListener('pointerenter', onEnter);
      wrap.removeEventListener('pointerleave', onLeave);
      wrap.removeEventListener('pointerdown', onDown);
      wrap.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointermove', onMove);
      cv.removeEventListener('webglcontextlost', onLost);
      cv.removeEventListener('webglcontextrestored', onRestored);
      if (gl) {
        if (buffer) gl.deleteBuffer(buffer);
        if (program) gl.deleteProgram(program);
      }
    };
  }, [size]);

  return (
    <div
      ref={wrapRef}
      aria-hidden
      className={cn(
        'relative shrink-0 rounded-full transition-transform duration-300 ease-out-soft hover:scale-[1.05] active:scale-95',
        className
      )}
      style={{ width: size, height: size }}
    >
      <span
        ref={haloRef}
        className="pointer-events-none absolute -inset-[22%] rounded-full opacity-75 transition-opacity duration-300"
      />
      <canvas ref={canvasRef} className="relative block h-full w-full rounded-full" />
    </div>
  );
}
