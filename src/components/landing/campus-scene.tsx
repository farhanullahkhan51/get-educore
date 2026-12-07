import { Environment, Lightformer, Sky } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import * as THREE from "three";
import { DEPARTMENTS, type Department, type DepartmentId } from "./campus-data";

const CAMERA_POSITION: [number, number, number] = [0, 3.5, 14];
const CAMPUS_RADIUS = 14;

type SceneProps = {
  selectedId: DepartmentId | null;
  targetPan: MutableRefObject<number>;
  dragMoved: MutableRefObject<boolean>;
  reducedMotion: boolean;
  onSelect: (id: DepartmentId) => void;
  onReady: () => void;
};

function seededRandom(seed: number) {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

function makeSurfaceTexture(kind: "stone" | "grass" | "paving") {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext("2d")!;
  const random = seededRandom(kind === "stone" ? 41 : kind === "grass" ? 73 : 97);
  const base = kind === "stone" ? "#c8bda6" : kind === "grass" ? "#52634f" : "#aaa18e";
  context.fillStyle = base;
  context.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 4200; i += 1) {
    const light = random() > 0.48;
    context.fillStyle = light ? "rgba(255,255,255,0.055)" : "rgba(18,25,24,0.055)";
    const size = random() * 2 + 0.4;
    context.fillRect(random() * 256, random() * 256, size, size);
  }

  if (kind === "stone") {
    context.strokeStyle = "rgba(66,57,45,0.12)";
    context.lineWidth = 1;
    for (let y = 32; y < 256; y += 32) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(256, y);
      context.stroke();
      const offset = (y / 32) % 2 === 0 ? 32 : 0;
      for (let x = offset; x < 256; x += 64) {
        context.beginPath();
        context.moveTo(x, y - 32);
        context.lineTo(x, y);
        context.stroke();
      }
    }
  }

  if (kind === "paving") {
    context.strokeStyle = "rgba(48,44,38,0.18)";
    context.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      context.beginPath();
      context.moveTo(i, 0);
      context.lineTo(i, 256);
      context.stroke();
      context.beginPath();
      context.moveTo(0, i);
      context.lineTo(256, i);
      context.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(kind === "grass" ? 28 : kind === "paving" ? 10 : 2.5, kind === "grass" ? 28 : kind === "paving" ? 10 : 1.8);
  texture.anisotropy = 4;
  return texture;
}

function useSurfaceTextures() {
  const textures = useMemo(
    () => ({ stone: makeSurfaceTexture("stone"), grass: makeSurfaceTexture("grass"), paving: makeSurfaceTexture("paving") }),
    [],
  );
  useEffect(() => () => Object.values(textures).forEach((texture) => texture.dispose()), [textures]);
  return textures;
}

function makeSignTexture(title: string, subtitle: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 256;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#172438";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = "#c9a65a";
  context.lineWidth = 8;
  context.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);
  context.textAlign = "center";
  context.fillStyle = "#f4efe4";
  context.font = "600 58px Georgia, serif";
  context.fillText(title.toUpperCase(), 512, 116);
  context.fillStyle = "#c9a65a";
  context.font = "500 30px Arial, sans-serif";
  context.fillText(subtitle.toUpperCase(), 512, 180);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function Window({ x }: { x: number }) {
  return (
    <group position={[x, 2.35, 0.81]}>
      <mesh castShadow>
        <boxGeometry args={[1.18, 1.72, 0.12]} />
        <meshStandardMaterial color="#e0d7c5" roughness={0.75} />
      </mesh>
      <mesh position={[0, 0, 0.075]}>
        <boxGeometry args={[0.98, 1.52, 0.06]} />
        <meshStandardMaterial color="#375166" metalness={0.35} roughness={0.18} />
      </mesh>
      <mesh position={[0, 0, 0.12]}>
        <boxGeometry args={[0.055, 1.52, 0.04]} />
        <meshStandardMaterial color="#cfc4ad" roughness={0.7} />
      </mesh>
      <mesh position={[0, 0, 0.12]}>
        <boxGeometry args={[0.98, 0.055, 0.04]} />
        <meshStandardMaterial color="#cfc4ad" roughness={0.7} />
      </mesh>
    </group>
  );
}

function DepartmentBuilding({
  department,
  selected,
  targetPan,
  dragMoved,
  reducedMotion,
  stone,
  onSelect,
}: {
  department: Department;
  selected: boolean;
  targetPan: MutableRefObject<number>;
  dragMoved: MutableRefObject<boolean>;
  reducedMotion: boolean;
  stone: THREE.Texture;
  onSelect: (id: DepartmentId) => void;
}) {
  const pivot = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const signTexture = useMemo(() => makeSignTexture(department.name, department.audience), [department]);
  useEffect(() => () => signTexture.dispose(), [signTexture]);
  useEffect(() => () => { document.body.style.cursor = ""; }, []);

  useFrame((_, delta) => {
    if (!pivot.current) return;
    const destination = selected ? -Math.PI * 0.62 : 0;
    pivot.current.rotation.y = reducedMotion
      ? destination
      : THREE.MathUtils.damp(pivot.current.rotation.y, destination, 7, Math.min(delta, 0.05));
  });

  const radians = (department.angle * Math.PI) / 180;
  const x = Math.sin(radians) * CAMPUS_RADIUS;
  const z = CAMERA_POSITION[2] - Math.cos(radians) * CAMPUS_RADIUS;

  function handleClick(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    if (dragMoved.current) return;
    targetPan.current = -radians;
    onSelect(department.id);
  }

  return (
    <group
      position={[x, 0, z]}
      rotation={[0, -radians, 0]}
      onClick={handleClick}
      onPointerOver={(event) => {
        event.stopPropagation();
        setHovered(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = "";
      }}
    >
      <mesh position={[0, 0.12, 0.45]} receiveShadow castShadow>
        <boxGeometry args={[6.25, 0.24, 2.45]} />
        <meshStandardMaterial color="#8f8879" roughness={0.92} />
      </mesh>
      <mesh position={[0, 0.32, 0.32]} receiveShadow castShadow>
        <boxGeometry args={[5.95, 0.2, 2.05]} />
        <meshStandardMaterial color="#b0a692" roughness={0.88} />
      </mesh>
      <mesh position={[0, 2.65, 0]} castShadow receiveShadow>
        <boxGeometry args={[5.6, 4.65, 1.5]} />
        <meshStandardMaterial map={stone} color={hovered || selected ? "#e0d2b5" : "#ffffff"} roughness={0.86} />
      </mesh>
      <mesh position={[0, 4.83, 0.06]} castShadow>
        <boxGeometry args={[5.95, 0.25, 1.78]} />
        <meshStandardMaterial color="#ddd3bf" roughness={0.78} />
      </mesh>
      <mesh position={[0, 5.52, -0.02]} rotation={[0, Math.PI / 4, 0]} scale={[1, 1, 0.42]} castShadow>
        <coneGeometry args={[4.15, 1.25, 4]} />
        <meshStandardMaterial color="#263747" metalness={0.18} roughness={0.62} />
      </mesh>
      <mesh position={[0, 5.01, 0.86]} castShadow>
        <boxGeometry args={[5.75, 0.12, 0.16]} />
        <meshStandardMaterial color="#bbaa87" roughness={0.72} />
      </mesh>

      <Window x={-1.75} />
      <Window x={1.75} />

      {[-2.5, 2.5].map((column) => (
        <group key={column} position={[column, 2.05, 1.03]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.13, 0.17, 3.5, 12]} />
            <meshStandardMaterial color="#ded4c0" roughness={0.78} />
          </mesh>
          <mesh position={[0, -1.72, 0]}>
            <cylinderGeometry args={[0.23, 0.23, 0.12, 12]} />
            <meshStandardMaterial color="#c7bca6" roughness={0.8} />
          </mesh>
        </group>
      ))}

      <mesh position={[0, 1.76, 0.775]}>
        <planeGeometry args={[1.62, 2.88]} />
        <meshStandardMaterial color="#101923" roughness={0.95} />
      </mesh>
      <mesh position={[0, 3.82, 0.79]}>
        <planeGeometry args={[3.7, 0.92]} />
        <meshBasicMaterial map={signTexture} toneMapped={false} />
      </mesh>

      <group ref={pivot} position={[-0.72, 1.75, 0.87]}>
        <mesh position={[0.72, 0, 0]} castShadow>
          <boxGeometry args={[1.44, 2.72, 0.13]} />
          <meshStandardMaterial color={selected ? "#354b5c" : "#243849"} metalness={0.22} roughness={0.48} />
        </mesh>
        {[-0.62, 0.42].map((panel) => (
          <mesh key={panel} position={[0.72, panel, 0.075]}>
            <boxGeometry args={[1.05, 0.72, 0.035]} />
            <meshStandardMaterial color="#426078" metalness={0.42} roughness={0.22} />
          </mesh>
        ))}
        <mesh position={[1.19, -0.03, 0.13]} castShadow>
          <sphereGeometry args={[0.065, 12, 12]} />
          <meshStandardMaterial color="#d6b66e" metalness={0.85} roughness={0.2} />
        </mesh>
      </group>
    </group>
  );
}

function PathToDepartment({ department, paving }: { department: Department; paving: THREE.Texture }) {
  const radians = (department.angle * Math.PI) / 180;
  const end = new THREE.Vector3(Math.sin(radians) * CAMPUS_RADIUS, 0.015, CAMERA_POSITION[2] - Math.cos(radians) * CAMPUS_RADIUS + 1.2);
  const start = new THREE.Vector3(0, 0.015, CAMERA_POSITION[2] - 0.8);
  const midpoint = start.clone().add(end).multiplyScalar(0.5);
  const length = start.distanceTo(end);
  const rotation = Math.atan2(end.x - start.x, end.z - start.z);
  return (
    <mesh position={midpoint} rotation={[-Math.PI / 2, 0, rotation]} receiveShadow>
      <planeGeometry args={[1.8, length]} />
      <meshStandardMaterial map={paving} roughness={0.94} />
    </mesh>
  );
}

function CameraRig({ targetPan, reducedMotion }: { targetPan: MutableRefObject<number>; reducedMotion: boolean }) {
  const current = useRef(0);
  useFrame(({ camera }, delta) => {
    current.current = reducedMotion
      ? targetPan.current
      : THREE.MathUtils.damp(current.current, targetPan.current, 6, Math.min(delta, 0.05));
    camera.position.set(...CAMERA_POSITION);
    camera.rotation.order = "YXZ";
    camera.rotation.set(-0.055, current.current, 0);
  });
  return null;
}

function ReadySignal({ onReady }: { onReady: () => void }) {
  const sent = useRef(false);
  useFrame(() => {
    if (sent.current) return;
    sent.current = true;
    onReady();
  });
  return null;
}

export function CampusScene({ selectedId, targetPan, dragMoved, reducedMotion, onSelect, onReady }: SceneProps) {
  const textures = useSurfaceTextures();
  return (
    <>
      <fog attach="fog" args={["#aab7b5", 30, 78]} />
      <Sky distance={450000} sunPosition={[12, 7, 8]} inclination={0.52} azimuth={0.2} turbidity={7} rayleigh={1.4} />
      <hemisphereLight args={["#d9e6ed", "#4a5142", 1.15]} />
      <directionalLight
        position={[10, 16, 12]}
        intensity={2.6}
        color="#fff0d4"
        castShadow
        shadow-mapSize={[1536, 1536]}
        shadow-camera-left={-22}
        shadow-camera-right={22}
        shadow-camera-top={18}
        shadow-camera-bottom={-18}
        shadow-camera-near={1}
        shadow-camera-far={55}
        shadow-bias={-0.00025}
      />
      <Environment resolution={128}>
        <Lightformer intensity={1.5} position={[0, 8, 4]} scale={[12, 8, 1]} />
        <Lightformer intensity={0.8} color="#a9c4d4" position={[-8, 3, 2]} rotation-y={Math.PI / 2} scale={[12, 4, 1]} />
      </Environment>

      <mesh position={[0, -0.04, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[140, 140]} />
        <meshStandardMaterial map={textures.grass} roughness={1} />
      </mesh>
      <mesh position={[0, -0.01, 5]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[15.5, 64]} />
        <meshStandardMaterial map={textures.paving} color="#c0b7a3" roughness={0.96} />
      </mesh>
      {DEPARTMENTS.map((department) => (
        <PathToDepartment key={`path-${department.id}`} department={department} paving={textures.paving} />
      ))}

      <group>
        {DEPARTMENTS.map((department) => (
          <DepartmentBuilding
            key={department.id}
            department={department}
            selected={selectedId === department.id}
            targetPan={targetPan}
            dragMoved={dragMoved}
            reducedMotion={reducedMotion}
            stone={textures.stone}
            onSelect={onSelect}
          />
        ))}
      </group>

      <CameraRig targetPan={targetPan} reducedMotion={reducedMotion} />
      <ReadySignal onReady={onReady} />
    </>
  );
}
