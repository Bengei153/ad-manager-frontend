import { useEffect, useRef } from 'react'

const vertexShader = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`

const fragmentShader = `#version 300 es
precision highp float;
uniform vec2 u_resolution;
uniform vec2 u_pointer;
uniform float u_time;
out vec4 outColor;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  float aspect = u_resolution.x / u_resolution.y;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 pointer = (u_pointer - 0.5) * vec2(aspect, 1.0);
  float t = u_time * 0.12;
  float field = noise(p * 2.1 + vec2(t, -t)) * 0.55
              + noise(p * 3.8 - vec2(t * 0.7, t * 0.45)) * 0.3
              + noise(p * 7.0 + t * 0.25) * 0.15;
  float glow = exp(-length((p - pointer) * vec2(0.7, 1.0)) * 2.8) * 0.15;
  float band = smoothstep(0.32, 0.9, field + (uv.y * 0.34) + glow);
  vec3 deep = vec3(0.035, 0.12, 0.083);
  vec3 jade = vec3(0.12, 0.38, 0.24);
  vec3 lime = vec3(0.68, 0.83, 0.38);
  vec3 color = mix(deep, jade, smoothstep(0.15, 0.88, field + uv.y * 0.24));
  color = mix(color, lime, band * 0.14);
  color += vec3(0.21, 0.48, 0.31) * glow * smoothstep(0.15, 0.8, field);
  outColor = vec4(color, 1.0);
}
`

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

export default function ShaderBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const gl = canvas?.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' })
    if (!canvas || !gl) return

    const vertex = compile(gl, gl.VERTEX_SHADER, vertexShader)
    const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentShader)
    if (!vertex || !fragment) return
    const program = gl.createProgram()
    if (!program) return
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return

    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
    gl.useProgram(program)
    const position = gl.getAttribLocation(program, 'position')
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
    const resolution = gl.getUniformLocation(program, 'u_resolution')
    const pointer = gl.getUniformLocation(program, 'u_pointer')
    const time = gl.getUniformLocation(program, 'u_time')
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    let point = { x: 0.78, y: 0.42 }
    let frame = 0
    let visible = true
    let previousTime = 0

    const resize = () => {
      const bounds = canvas.getBoundingClientRect()
      const scale = Math.min(window.devicePixelRatio || 1, 1.5)
      canvas.width = Math.max(1, Math.floor(bounds.width * scale))
      canvas.height = Math.max(1, Math.floor(bounds.height * scale))
      gl.viewport(0, 0, canvas.width, canvas.height)
    }
    const draw = (now: number) => {
      if (!visible) { frame = 0; return }
      if (now - previousTime < 30) { frame = requestAnimationFrame(draw); return }
      previousTime = now
      gl.uniform2f(resolution, canvas.width, canvas.height)
      gl.uniform2f(pointer, point.x, point.y)
      gl.uniform1f(time, reducedMotion ? 0 : now / 1000)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      if (!reducedMotion) frame = requestAnimationFrame(draw)
    }
    const observe = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible && !frame && !reducedMotion) frame = requestAnimationFrame(draw)
    })
    observe.observe(canvas)
    const move = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      point = { x: (event.clientX - rect.left) / rect.width, y: 1 - (event.clientY - rect.top) / rect.height }
    }
    canvas.parentElement?.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('resize', resize)
    resize()
    if (!reducedMotion) frame = requestAnimationFrame(draw)
    else draw(0)
    return () => {
      cancelAnimationFrame(frame)
      observe.disconnect()
      canvas.parentElement?.removeEventListener('pointermove', move)
      window.removeEventListener('resize', resize)
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
      gl.deleteShader(vertex)
      gl.deleteShader(fragment)
    }
  }, [])

  return <canvas ref={canvasRef} className="shader-canvas" aria-hidden="true" />
}
