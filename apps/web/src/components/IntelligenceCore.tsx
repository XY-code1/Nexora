import { useEffect, useRef } from 'react'

// Orthographic projection of a rippling sphere. Decorative, not memory data.
export default function IntelligenceCore({ busy = false }: { busy?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !window.matchMedia || !window.CanvasRenderingContext2D) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let visible = true
    let frame = 0, last = -100, phase = 0, tilt = 0, target = 0
    const draw = (now: number) => {
      if (!motion.matches && !document.hidden) frame = requestAnimationFrame(draw)
      if (!motion.matches && now - last < 32) return
      phase += motion.matches ? 0 : Math.min(50, now - last) * (busy ? .002 : .00042)
      last = now
      tilt += (target - tilt) * .1
      ctx.clearRect(0, 0, 480, 480)
      const radius = 177 + 5 * Math.sin(phase * 3)
      for (let row = 0; row < 36; row++) {
        const u = (row / 35 - .5) * 2.94
        ctx.beginPath()
        for (let i = 0; i <= 96; i++) {
          const v = i * Math.PI / 48
          const w = u + .22 * Math.cos(u) * Math.sin(3 * v + phase * 2 + u * 3)
          const x = Math.cos(w) * Math.cos(v + phase)
          const z = Math.cos(w) * Math.sin(v + phase)
          const y = Math.sin(w) * .87 + z * .49
          const angle = tilt + .38
          const px = 240 + radius * (x * Math.cos(angle) - y * Math.sin(angle))
          const py = 240 + radius * (x * Math.sin(angle) + y * Math.cos(angle))
          ctx.lineTo(px, py)
          if ((i * 37 + row * 13) % 41 === 0) {
            ctx.fillStyle = 'rgba(206,248,255,.85)'
            ctx.fillRect(px, py, 2.6, 2.6)
          }
        }
        ctx.strokeStyle = `hsla(${187 + row * 2.2},100%,75%,${busy ? .65 : .34})`
        ctx.stroke()
      }
    }
    const restart = () => {
      cancelAnimationFrame(frame)
      if (visible && !document.hidden) draw(performance.now())
    }
    const move = (e: PointerEvent) => {
      if (!motion.matches) target = e.offsetX / canvas.clientWidth - .5
    }
    const leave = () => { target = 0 }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      visible = entries[entries.length - 1].isIntersecting
      restart()
    })
    observer?.observe(canvas)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerleave', leave)
    motion.addEventListener('change', restart)
    document.addEventListener('visibilitychange', restart)
    restart()
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', leave)
      motion.removeEventListener('change', restart)
      document.removeEventListener('visibilitychange', restart)
    }
  }, [busy])
  return <canvas ref={ref} className="intelligence-core" width="480" height="480" aria-hidden="true" />
}
