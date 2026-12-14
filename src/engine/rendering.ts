import type { Atom, Molecule, Bond } from "../types/chem";
import { clippedLine } from "./geometry";
import { valenceMap } from "./valence";
import { adjacency } from "./chemistry";
import { currentKit, toolkitMol } from "./toolkit";
export interface Wedge { reverse:boolean; hashed:boolean }
export interface RenderOptions {
  showCarbons: boolean;
  showHydrogens: boolean;
  dark: boolean;
}
export function atomLabel(a: Atom, degree: number, showCarbons = false) {
  return (
    a.element !== "C" ||
    showCarbons ||
    degree === 0 ||
    a.charge !== 0 ||
    !!a.isotope
  );
}
export function bondSegments(
  b: Bond,
  a: Atom,
  d: Atom,
  labelA: boolean,
  labelB: boolean,
  wedge?:Wedge,
) {
  const p = clippedLine(a, d, labelA ? 18 : 0, labelB ? 18 : 0);
  if (wedge) {
    const steps=wedge.hashed?7:Math.max(10,Math.ceil(Math.hypot(p.x2-p.x1,p.y2-p.y1)));
    return Array.from({length:steps},(_,i)=>{
      const t=(i+0.5)/steps, width=4.5*t, f=wedge.reverse?1-t:t;
      const x=p.x1+(p.x2-p.x1)*f, y=p.y1+(p.y2-p.y1)*f;
      return {x1:x-p.nx*width,y1:y-p.ny*width,x2:x+p.nx*width,y2:y+p.ny*width,dashed:false};
    });
  }
  const offsets =
    b.type === "double"
      ? [-2.7, 2.7]
      : b.type === "triple"
        ? [-4.5, 0, 4.5]
        : b.type === "aromatic"
          ? [0, 6]
          : [0];
  return offsets.map((offset, i) => ({
    x1: p.x1 + p.nx * offset,
    y1: p.y1 + p.ny * offset,
    x2: p.x2 + p.nx * offset,
    y2: p.y2 + p.ny * offset,
    dashed: b.type === "aromatic" && i === 1,
  }));
}
export function renderContext(m: Molecule, kit=currentKit()) {
  const wedges=new Map<string,Wedge>();

  if (kit && m.atoms.some(a=>a.stereo)) {
    try {
      const mol=toolkitMol(kit,m);
      try {
        const block=mol.get_v3Kmolblock().split("BEGIN BOND")[1]?.split("END BOND")[0] ?? "";
        for (const hit of block.matchAll(/V30 (\d+) 1 (\d+) \d+ .*?CFG=([13])/g)) {
          const bond=m.bonds[Number(hit[1])-1];
          if (bond) wedges.set(bond.id,{reverse:m.atoms[Number(hit[2])-1]?.id!==bond.atomA,hashed:hit[3]==="3"});
        }
      } finally { mol.delete(); }
    } catch { /* Incomplete edits are diagnosed by the analysis panel. */ }
  }
  return {
    wedges,
    valences: valenceMap(m),
    adj: adjacency(m),
    atomMap: new Map(m.atoms.map((a) => [a.id, a])),
  };
}
