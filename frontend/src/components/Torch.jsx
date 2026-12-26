import { useMemo, useEffect, useRef, useLayoutEffect } from 'react'
import { AdditiveBlending, CanvasTexture, Quaternion, Vector3 } from 'three'

import { torchDirection } from '../lib/torchPose.js'

const sparkCount = 22

// Derive each streak from playback time so pausing and seeking freeze the
// same spray. The nozzle's local Y axis follows the model's up direction.
function WeldSparks({ seconds }) {
  const positions = useMemo(() => new Float32Array(sparkCount * 6), [])
  const attribute = useRef(null)
  useLayoutEffect(() => {
    for (let i = 0; i < sparkCount; i++) {
      const lifetime = 0.14 + (i % 6) * 0.023
      const phase = seconds / lifetime + i * 0.618
      const angle = i * 2.4 + Math.floor(phase) * 1.73
      const speed = 22 + (i % 7) * 6
      const age = phase % 1
      for (let end = 0; end < 2; end++) {
        const t = Math.max(0, age - end * 0.26 * (1 - age)) * lifetime
        attribute.current.setXYZ(
          i * 2 + end,
          Math.cos(angle) * speed * t,
          0.15 + t * (38 + (i % 4) * 9 - 150 * t),
          Math.sin(angle) * speed * t,
        )
      }
    }
    attribute.current.needsUpdate = true
  }, [seconds])
  return (
    <lineSegments frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute ref={attribute} attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <lineBasicMaterial
        color="#ffc56b"
        toneMapped={false}
        transparent
        depthWrite={false}
        blending={AdditiveBlending}
      />
    </lineSegments>
  )
}

export default function Torch({ geometry, frame, scale, size, upAxis }) {
  const direction = torchDirection(geometry, frame, scale, size, upAxis)
  const rotation = direction && new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction)
  const glow = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const ctx = canvas.getContext('2d')
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    gradient.addColorStop(0, 'white')
    gradient.addColorStop(0.15, '#a6f5ff')
    gradient.addColorStop(0.38, '#36afff90')
    gradient.addColorStop(1, '#008aff00')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 128, 128)
    return new CanvasTexture(canvas)
  }, [])
  useEffect(() => () => glow.dispose(), [glow])
  // An outline keeps the tip readable when the part hides the nozzle.
  const marker = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const ctx = canvas.getContext('2d')
    ctx.beginPath()
    ctx.arc(64, 64, 50, 0, Math.PI * 2)
    ctx.strokeStyle = '#07100c'
    ctx.lineWidth = 11
    ctx.stroke()
    ctx.strokeStyle = 'white'
    ctx.lineWidth = 6
    ctx.stroke()
    return new CanvasTexture(canvas)
  }, [])
  useEffect(() => () => marker.dispose(), [marker])
  const arc = frame.step.kind === 'weld' && !frame.done
  const seconds = arc ? frame.distance / frame.step.speed : 0
  const flare = 13 + 1.2 * Math.sin(seconds * 43) + Math.sin(seconds * 71)
  return (
    <group position={frame.point.map((v) => v / scale)} scale={size} quaternion={rotation ?? new Quaternion()}>
      <group visible={Boolean(direction)}>
        <mesh position={[0, 1.6, 0]}>
          <cylinderGeometry args={[0.08, 0.08, 3.2, 12]} />
          <meshBasicMaterial color="#eee5c9" />
        </mesh>
        <mesh position={[0, 4.7, 0]}>
          <cylinderGeometry args={[1.15, 0.72, 4.6, 32]} />
          <meshStandardMaterial color="#d18246" metalness={0.45} roughness={0.32} />
        </mesh>
        <mesh position={[0, 7, 0]}>
          <cylinderGeometry args={[1.32, 1.32, 1, 32]} />
          <meshStandardMaterial color="#d1d7d8" metalness={0.45} />
        </mesh>
        <mesh position={[0, 10.5, 0]}>
          <cylinderGeometry args={[1, 1.2, 6, 32]} />
          <meshStandardMaterial color="#31383c" />
        </mesh>
        <mesh position={[0, 11, 0]}>
          <cylinderGeometry args={[1.12, 1.16, 0.65, 32]} />
          <meshBasicMaterial color={arc ? '#ffab48' : '#80ead6'} />
        </mesh>
      </group>
      {arc && (
        <>
          <WeldSparks seconds={seconds} />
          <sprite scale={[flare, flare, 1]} position={[0, 0.35, 0]}>
            <spriteMaterial map={glow} blending={AdditiveBlending} depthWrite={false} toneMapped={false} />
          </sprite>
          <pointLight position={[0, 1, 0]} color="#87deff" intensity={8 * size * size} distance={8 * size} />
        </>
      )}
      <sprite scale={arc ? [3.6, 3.6, 1] : [5, 5, 1]} renderOrder={11}>
        <spriteMaterial
          map={marker}
          color={arc ? '#ffd9a8' : '#80ead6'}
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </sprite>
      <mesh renderOrder={10}>
        <sphereGeometry args={[0.5, 16, 12]} />
        <meshBasicMaterial depthTest={false} depthWrite={false} color={arc ? 'white' : '#80ead6'} />
      </mesh>
    </group>
  )
}
