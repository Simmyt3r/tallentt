// Path: src/components/Vault3DRoom.jsx
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { Award, Box, Lock } from 'lucide-react'

const THEME_PALETTE = {
  obsidian: { bg: 0x0b1021, floor: 0x131a33, wall: 0x0e152b, trim: 0x3850c8, accent: 0x5c73ff },
  ivory: { bg: 0xf4f1ea, floor: 0xe6e0d4, wall: 0xfaf7f0, trim: 0x1e2c6b, accent: 0x0a13e6 },
  cobalt: { bg: 0x061038, floor: 0x0a174e, wall: 0x081340, trim: 0x8ea2ff, accent: 0xf5c451 },
}

const TIER_METAL = {
  Diamond: { color: 0x8ae8ff, metalness: 0.9, roughness: 0.12, emissive: 0x164468 },
  Gold: { color: 0xf4c44e, metalness: 0.92, roughness: 0.18, emissive: 0x3b2a06 },
  Silver: { color: 0xd6deec, metalness: 0.88, roughness: 0.22, emissive: 0x1c2334 },
  Bronze: { color: 0xc97b4b, metalness: 0.85, roughness: 0.28, emissive: 0x2c1409 },
}

function buildTrophyGroup(achievement, index, total, trimColor) {
  const group = new THREE.Group()
  const radius = Math.max(3.1, Math.min(5.2, 2.4 + total * 0.28))
  const angle = (index / Math.max(1, total)) * Math.PI * 2 - Math.PI / 2
  group.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
  group.lookAt(0, 0, 0)

  // Stepped octagonal museum plinth
  const baseGeo = new THREE.CylinderGeometry(0.58, 0.66, 0.18, 8)
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e253e, metalness: 0.3, roughness: 0.6 })
  const baseMesh = new THREE.Mesh(baseGeo, baseMat)
  baseMesh.position.y = 0.09
  group.add(baseMesh)

  const colGeo = new THREE.CylinderGeometry(0.42, 0.48, 1.05, 8)
  const colMat = new THREE.MeshStandardMaterial({ color: 0x273052, metalness: 0.35, roughness: 0.45 })
  const colMesh = new THREE.Mesh(colGeo, colMat)
  colMesh.position.y = 0.705
  group.add(colMesh)

  const plaqueGeo = new THREE.BoxGeometry(0.54, 0.16, 0.05)
  const plaqueMat = new THREE.MeshStandardMaterial({ color: trimColor, metalness: 0.8, roughness: 0.25 })
  const plaque = new THREE.Mesh(plaqueGeo, plaqueMat)
  plaque.position.set(0, 0.75, 0.46)
  group.add(plaque)

  // Tier sculpture on top of plinth
  const spec = TIER_METAL[achievement.tier] || TIER_METAL.Gold
  const trophyMat = new THREE.MeshStandardMaterial({
    color: spec.color,
    metalness: spec.metalness,
    roughness: spec.roughness,
    emissive: spec.emissive,
    emissiveIntensity: 0.28,
  })

  const sculpture = new THREE.Group()
  sculpture.position.y = 1.68

  if (achievement.tier === 'Diamond') {
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), trophyMat)
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.03, 12, 32), trophyMat)
    halo.rotation.x = Math.PI / 3
    sculpture.add(core, halo)
  } else if (achievement.tier === 'Silver') {
    const ring = new THREE.Mesh(new THREE.TorusKnotGeometry(0.22, 0.06, 48, 10), trophyMat)
    sculpture.add(ring)
  } else if (achievement.tier === 'Bronze') {
    const shield = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), trophyMat)
    sculpture.add(shield)
  } else {
    // Gold chalice + crown band
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.11, 0.42, 16), trophyMat)
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.18, 0.24, 12), trophyMat)
    stem.position.y = -0.28
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.025, 10, 24), trophyMat)
    rim.rotation.x = Math.PI / 2
    rim.position.y = 0.21
    sculpture.add(cup, stem, rim)
  }

  sculpture.userData.achievement = achievement
  baseMesh.userData.achievement = achievement
  colMesh.userData.achievement = achievement
  group.userData = { achievement, sculpture, baseAngle: angle }
  group.add(sculpture)
  return group
}

export default function Vault3DRoom({
  achievements = [],
  theme = 'obsidian',
  allow3d = true,
  selectedId = null,
  onSelect,
  ownerUsername,
  workPassTier = 'Bronze',
}) {
  const hostRef = useRef(null)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect

  const [preset, setPreset] = useState('overview')
  const [webglFailed, setWebglFailed] = useState(false)
  const cameraTargetRef = useRef(null)

  useEffect(() => {
    if (!allow3d) return undefined
    const container = hostRef.current
    if (!container) return undefined

    let renderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    } catch {
      setWebglFailed(true)
      return undefined
    }

    const palette = THEME_PALETTE[theme] || THEME_PALETTE.obsidian
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(palette.bg)
    scene.fog = new THREE.Fog(palette.bg, 10, 26)

    const width = container.clientWidth || 720
    const height = container.clientHeight || 460
    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 60)
    camera.position.set(0, 4.3, 8.2)

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const pmrem = new THREE.PMREMGenerator(renderer)
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = envTex

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.07
    controls.maxPolarAngle = Math.PI / 2 - 0.05
    controls.minDistance = 2.6
    controls.maxDistance = 12.5
    controls.target.set(0, 1.3, 0)
    controls.update()

    // Architectural room floor + outer sanctuary colonnade
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(9.2, 9.2, 0.12, 48),
      new THREE.MeshStandardMaterial({ color: palette.floor, metalness: 0.25, roughness: 0.55 }),
    )
    floor.position.y = -0.06
    scene.add(floor)

    const ringLine = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 2.74, 48),
      new THREE.MeshStandardMaterial({ color: palette.accent, emissive: palette.accent, emissiveIntensity: 0.45, side: THREE.DoubleSide }),
    )
    ringLine.rotation.x = -Math.PI / 2
    ringLine.position.y = 0.01
    scene.add(ringLine)

    // 8 structural gallery pillars around room perimeter
    const pillarGeo = new THREE.CylinderGeometry(0.18, 0.22, 4.6, 12)
    const pillarMat = new THREE.MeshStandardMaterial({ color: palette.wall, metalness: 0.2, roughness: 0.7 })
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8
      const pillar = new THREE.Mesh(pillarGeo, pillarMat)
      pillar.position.set(Math.cos(a) * 8.4, 2.3, Math.sin(a) * 8.4)
      scene.add(pillar)
    }

    // Center Work Pass Crest spire
    const spireGroup = new THREE.Group()
    const centerBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.1, 0.35, 12),
      new THREE.MeshStandardMaterial({ color: 0x1b233d, metalness: 0.45, roughness: 0.4 }),
    )
    centerBase.position.y = 0.175
    const crestTier = TIER_METAL[workPassTier] || TIER_METAL.Gold
    const crestCrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.62, 0),
      new THREE.MeshStandardMaterial({
        color: crestTier.color,
        metalness: 0.92,
        roughness: 0.1,
        emissive: crestTier.emissive,
        emissiveIntensity: 0.4,
      }),
    )
    crestCrystal.position.y = 1.65
    const crestRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.92, 0.035, 12, 40),
      new THREE.MeshStandardMaterial({ color: palette.accent, emissive: palette.accent, emissiveIntensity: 0.5 }),
    )
    crestRing.position.y = 1.65
    crestRing.rotation.x = Math.PI / 2.6
    spireGroup.add(centerBase, crestCrystal, crestRing)
    scene.add(spireGroup)

    // Key light + subtle rim light
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.4)
    keyLight.position.set(4, 9, 5)
    scene.add(keyLight)
    scene.add(new THREE.AmbientLight(0xdce6ff, 0.45))

    // Trophy pedestals
    const trophyGroups = achievements.slice(0, 12).map((ach, idx, arr) => {
      const g = buildTrophyGroup(ach, idx, arr.length, palette.accent)
      scene.add(g)
      return g
    })

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downXY = null

    const onPointerDown = (e) => {
      downXY = { x: e.clientX, y: e.clientY }
    }
    const onPointerUp = (e) => {
      if (!downXY) return
      const dist = Math.hypot(e.clientX - downXY.x, e.clientY - downXY.y)
      downXY = null
      if (dist > 6) return
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(trophyGroups, true)
      const hitAch = hits.find((h) => h.object?.userData?.achievement)?.object.userData.achievement
      if (hitAch) onSelectRef.current?.(hitAch)
    }
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointerup', onPointerUp)

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(240, entry.contentRect.width)
        const h = Math.max(280, entry.contentRect.height)
        camera.aspect = w / h
        camera.updateProjectionMatrix()
        renderer.setSize(w, h)
      }
    })
    ro.observe(container)

    let rafId = 0
    const clock = new THREE.Clock()
    const animate = () => {
      rafId = requestAnimationFrame(animate)
      const t = clock.getElapsedTime()
      crestCrystal.rotation.y = t * 0.45
      crestRing.rotation.z = t * 0.3
      for (let i = 0; i < trophyGroups.length; i++) {
        trophyGroups[i].userData.sculpture.rotation.y = t * 0.5 + i * 0.7
      }
      if (cameraTargetRef.current) {
        camera.position.lerp(cameraTargetRef.current.pos, 0.08)
        controls.target.lerp(cameraTargetRef.current.lookAt, 0.08)
        if (camera.position.distanceTo(cameraTargetRef.current.pos) < 0.08) {
          cameraTargetRef.current = null
        }
      }
      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(rafId)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      controls.dispose()
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose()
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
          mats.forEach((m) => m.dispose())
        }
      })
      envTex.dispose()
      pmrem.dispose()
      renderer.dispose()
    }
  }, [achievements, theme, allow3d, workPassTier])

  function applyPreset(nextPreset) {
    setPreset(nextPreset)
    if (nextPreset === 'crest') {
      cameraTargetRef.current = { pos: new THREE.Vector3(0, 2.3, 3.6), lookAt: new THREE.Vector3(0, 1.5, 0) }
    } else if (nextPreset === 'focus' && achievements.length) {
      const idx = Math.max(0, achievements.findIndex((a) => a.id === selectedId))
      const total = Math.min(12, achievements.length)
      const radius = Math.max(3.1, Math.min(5.2, 2.4 + total * 0.28))
      const angle = (idx / Math.max(1, total)) * Math.PI * 2 - Math.PI / 2
      const tx = Math.cos(angle) * radius
      const tz = Math.sin(angle) * radius
      cameraTargetRef.current = {
        pos: new THREE.Vector3(tx * 0.45, 2.2, tz * 0.45),
        lookAt: new THREE.Vector3(tx, 1.4, tz),
      }
    } else {
      cameraTargetRef.current = { pos: new THREE.Vector3(0, 4.3, 8.2), lookAt: new THREE.Vector3(0, 1.3, 0) }
    }
  }

  if (!allow3d || webglFailed) {
    return (
      <div className="rounded-2xl border border-black/15 bg-[#111837] p-5 text-white">
        <div className="flex items-center justify-between gap-2 border-b border-white/15 pb-3">
          <span className="flex items-center gap-2 text-[13px] font-black">
            <Box size={16} /> My Vault Sanctuary · @{ownerUsername}
          </span>
          <span className="flex items-center gap-1 text-[11px] text-white/70">
            <Lock size={12} /> Exhibition fallback
          </span>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {achievements.length === 0 ? (
            <p className="col-span-full text-[12px] text-white/70">No lifetime trophies vaulted yet.</p>
          ) : (
            achievements.map((ach) => (
              <button
                key={ach.id}
                type="button"
                onClick={() => onSelect?.(ach)}
                className={`rounded-xl border p-3 text-left transition ${
                  selectedId === ach.id ? 'border-[#5C73FF] bg-[#1D2856]' : 'border-white/15 bg-white/5 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-bold text-[#9FACFF]">
                  <span>{ach.tier}</span>
                  <span>+{ach.points} pts</span>
                </div>
                <p className="mt-1 text-[13px] font-black text-white">{ach.title}</p>
              </button>
            ))
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="relative overflow-hidden rounded-2xl border border-black/15 bg-[#0B1021]">
      <div ref={hostRef} className="h-[440px] w-full sm:h-[500px]" aria-label="3D My Vault gallery room" />

      <div className="pointer-events-none absolute top-3 right-3 left-3 flex items-start justify-between gap-3">
        <div className="pointer-events-auto rounded-xl bg-[#0B1021]/80 px-3 py-2 text-white backdrop-blur-md">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#9FACFF]">
            <Award size={13} />
            <span>{workPassTier} Niche Card Vault · @{ownerUsername}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-white/75">
            Drag to orbit · Click any pedestal trophy to inspect permanent metadata
          </p>
        </div>
      </div>

      <div className="pointer-events-auto absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-xl border border-white/15 bg-[#0B1021]/85 p-1.5 backdrop-blur-md">
        {[
          ['overview', 'Room Overview'],
          ['crest', 'Niche Card Crest'],
          ['focus', 'Focus Trophy'],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            disabled={key === 'focus' && achievements.length === 0}
            onClick={() => applyPreset(key)}
            className={`min-h-8 whitespace-nowrap rounded-lg px-3 text-[11px] font-bold transition disabled:opacity-40 ${
              preset === key ? 'bg-[#0A13E6] text-white' : 'text-white/80 hover:bg-white/10'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
