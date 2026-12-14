import type { MainModule, Mol } from "@rdkit/rdkit";
import type { Molecule } from "../models/Molecule";
import { emptyMolecule } from "../models/Molecule";
import { ELEMENTS } from "../utils/elementData";
import { valenceMap } from "./valence";
import { validateMolecule } from "./validation";

export interface ToolkitResult {
  smiles: string;
  logP: number;
  tpsa: number;
  molarRefractivity: number;
  donors: number;
  acceptors: number;
  rotatable: number;
  rings: number;
  heavyAtoms: number;
  charge: number;
  weight: number;
  engine: string;
}
export function parseSmilesFile(raw: string) {
  if (raw.length > 20000) throw new Error("SMILES files are limited to 20 KB.");
  const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  if (lines.length !== 1) throw new Error("Import one molecule at a time. Choose a SMILES file with a single entry.");
  const [smiles, ...name] = lines[0].split(/\s+/);
  return {smiles, name: name.join(" ").slice(0,120)};
}
interface JsonAtom { z?: number; impHs?: number; chg?: number; nRad?: number; isotope?: number; stereo?: string }
interface JsonBond { atoms: [number, number]; bo?: number; stereo?: string }
interface JsonMol {
  atoms: JsonAtom[]; bonds: JsonBond[];
  conformers?: { coords: number[][] }[];
  extensions?: { name: string; aromaticAtoms?: number[]; aromaticBonds?: number[] }[];
}
interface ToolkitJson { defaults: { atom: JsonAtom; bond: Partial<JsonBond> }; molecules: JsonMol[] }
export function chemistryKey(m: Molecule) {
  if (m.bonds.some(b => b.directional)) return JSON.stringify({atoms:m.atoms,bonds:m.bonds});
  return JSON.stringify({atoms: m.atoms.map(a => ({...a, x: 0, y: 0})), bonds: m.bonds});
}
let activeKit: MainModule | undefined;
export function registerKit(kit: MainModule) { activeKit=kit; }
export function currentKit() { return activeKit; }
export function toolkitMol(rdkit: MainModule, m: Molecule): Mol {
  activeKit = rdkit;
  if (!m.atoms.length) throw new Error("Draw or import a structure first.");
  if (m.atoms.length > 1500 || m.bonds.length > 6000) throw new Error("Structure exceeds the editor limits.");
  if (m.atoms.some(a => a.element === "R" || !ELEMENTS[a.element]?.number)) throw new Error("Replace unspecified or unsupported atoms before calculating descriptors.");
  if (m.bonds.some(b => b.stereo)) throw new Error("Stereo annotations cannot yet be exported faithfully by this editor.");
  if (validateMolecule(m).some(w => w.severity === "error" || /Incomplete aromatic|Unsupported aromatic/.test(w.message))) throw new Error("Invalid bonds or incomplete aromatic rings: resolve these before calculating descriptors.");
  const vals = valenceMap(m);
  const indices = new Map(m.atoms.map((a, i) => [a.id, i]));
  const atoms = m.atoms.map(a => {
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) throw new Error("Invalid atom coordinates.");
    const z = ELEMENTS[a.element]?.number;
    if (!z || a.element === "R") throw new Error("Replace unspecified or unsupported atoms before calculating descriptors.");
    const v = vals.get(a.id)!;
    if (v.over) throw new Error("Resolve over-valent atoms before calculating descriptors.");
    // RDKit tetrahedral parity is relative to incident bond insertion order.
    if (a.stereo) {
      const degree = m.bonds.filter(b=>b.atomA===a.id || b.atomB===a.id).length;
      if (degree < 3 || degree > 4) throw new Error("Stereo centre lost a neighbour. Undo or clear its configuration.");
    }
    return { z, ...(a.stereo ? {stereo:a.stereo==="@"?"ccw":"cw"} : {}), chg: a.charge, isotope: a.isotope ?? 0, impHs: v.implicitH };
  });
  const pairs = new Set<string>();
  const bonds = m.bonds.map(b => {
    const a = indices.get(b.atomA), c = indices.get(b.atomB);
    const pair = [a, c].sort().join(":");
    if (a === undefined || c === undefined || a === c || pairs.has(pair)) throw new Error("Invalid or duplicate bond in the structure.");
    pairs.add(pair);
    // Only explicitly stereospecified alkenes use the drawing to determine geometry.
    if (b.directional && b.type === "double") {
      const left = m.atoms[a], right = m.atoms[c];
      const side = (end:string, other:string) => {
        const adjacent = m.bonds.flatMap(edge => edge.atomA === end ? [edge.atomB] : edge.atomB === end ? [edge.atomA] : []).filter(id => id !== other);
        const signs = adjacent.map(id => {
          const p = m.atoms[indices.get(id)!];
          const cross = (right.x-left.x)*(p.y-left.y)-(right.y-left.y)*(p.x-left.x);
          return Math.abs(cross)<0.001 ? 0 : Math.sign(cross);
        });
        if (!signs.length || signs.includes(0) || new Set(signs).size !== signs.length)
          throw new Error("Double-bond geometry is ambiguous. Check the attached groups or undo the edit.");
        return {index:indices.get(adjacent[0])!, sign:signs[0]};
      };
      const first = side(b.atomA,b.atomB), second = side(b.atomB,b.atomA);
      return {atoms:[a,c],bo:2,stereo:first.sign === second.sign ? "cis" : "trans",stereoAtoms:[first.index,second.index]};
    }
    return { atoms: [a, c], bo: b.type === "triple" ? 3 : b.type === "double" ? 2 : 1 };
  });
  const json = { rdkitjson: { version: 12 }, defaults: { atom: { z: 6, impHs: 0, chg: 0, nRad: 0, isotope: 0, stereo: "unspecified" }, bond: { bo: 1, stereo: "unspecified" } }, molecules: [{ atoms, bonds, conformers: [{dim: 2, coords: "COORDINATES"}], extensions: [{ name: "rdkitRepresentation", formatVersion: 2, aromaticAtoms: m.atoms.flatMap((a,i) => a.aromatic ? [i] : []), aromaticBonds: m.bonds.flatMap((b,i) => b.type === "aromatic" ? [i] : []) }] }] };
  // RDKit's JSON coordinate reader requires floating-point JSON tokens, including zero.
  const coords = `[${m.atoms.map(a => `[${(a.x / 40).toFixed(6)},${(-a.y / 40).toFixed(6)}]`).join(",")}]`;
  let mol: Mol | null = null;
  try { mol = rdkit.get_mol(JSON.stringify(json).replace('"COORDINATES"', coords), JSON.stringify({assignStereo: !m.atoms.some(a=>a.stereo) && !m.bonds.some(b => b.directional)})); } catch { /* Report a useful error below. */ }
  if (!mol || !mol.is_valid()) { mol?.delete(); throw new Error("RDKit could not validate this structure. Review bonds, charges and aromatic rings."); }
  if (m.atoms.some(a=>a.stereo)) {
    try {
      const clean = rdkit.get_mol(mol.get_smiles());
      try {
        if (!clean || (clean.get_smiles().match(/@@?/g)?.length ?? 0) !== m.atoms.filter(a=>a.stereo).length)
          throw new Error("An edit removed a stereocentre. Undo or clear the affected configuration.");
      } finally { clean?.delete(); }
    } catch (e) { mol.delete(); throw e; }
  }
  return mol;
}
export function calculateToolkit(rdkit: MainModule, m: Molecule): ToolkitResult {
  const mol = toolkitMol(rdkit, m);
  try {
    const d = JSON.parse(mol.get_descriptors()) as Record<string, number>;
    const read = (key: string) => { if (!Number.isFinite(d[key])) throw new Error(`Descriptor ${key} is unavailable.`); return d[key]; };
    return { smiles: mol.get_smiles(), logP: read("CrippenClogP"), tpsa: read("tpsa"), molarRefractivity: read("CrippenMR"), donors: read("NumHBD"), acceptors: read("NumHBA"), rotatable: read("NumRotatableBonds"), rings: read("NumRings"), heavyAtoms: read("NumHeavyAtoms"), charge: m.atoms.reduce((s,a) => s + a.charge, 0), weight: read("amw"), engine: `RDKit ${rdkit.version()}` };
  } finally { mol.delete(); }
}
export class PreviewOnly extends Error {
  readonly canonical: string;
  readonly image: string;
  constructor(message:string, canonical:string, image:string) {
    super(message);
    this.canonical = canonical;
    this.image = image;
  }
}
export function importSmiles(rdkit: MainModule, input: string, name = "SMILES molecule"): Molecule {
  const text = input.trim();
  if (!text || text.length > 10000 || /\s|\|/.test(text)) throw new Error("Enter one SMILES string (up to 10,000 characters), without a name or CXSMILES annotations.");
  let mol: Mol | null = null;
  try { mol = rdkit.get_mol(text); } catch { /* Handled below. */ }
  if (!mol || !mol.is_valid()) { mol?.delete(); throw new Error("Invalid SMILES. Check atom symbols, brackets, ring numbers and valence."); }
  try {

    if (mol.get_num_atoms() > 1500 || mol.get_num_bonds() > 6000) throw new Error("SMILES exceeds the editor's atom or bond limits.");
    mol.set_new_coords();
    const json = JSON.parse(mol.get_json()) as ToolkitJson;
    const graph = json.molecules[0];
    if ((text.match(/@@?/g)?.length ?? 0) !== graph.atoms.filter(a=>a.stereo==="cw" || a.stereo==="ccw").length)
      throw new Error("A stereo marker does not identify a distinct tetrahedral centre. Check the attached groups.");
    const ext = graph.extensions?.find(e => e.name === "rdkitRepresentation");
    const aromaticAtoms = new Set(ext?.aromaticAtoms ?? []), aromaticBonds = new Set(ext?.aromaticBonds ?? []);
    const result = emptyMolecule();
    result.metadata.name = name.trim().slice(0,120) || "SMILES molecule";
    const targetH: number[] = [];
    result.atoms = graph.atoms.map((item, i) => {
      const a = {...json.defaults.atom, ...item};
      if (a.nRad) throw new Error("Radical structures are not supported by this editor yet.");
      if (a.stereo && !["cw","ccw","unspecified"].includes(a.stereo)) throw new Error("Unsupported stereochemistry.");
      const element = Object.entries(ELEMENTS).find(([,e]) => e.number === a.z)?.[0];
      if (!element || !a.z) throw new Error("SMILES contains an element or wildcard unsupported by the editor.");
      const xy = graph.conformers?.[0]?.coords[i];
      if (!xy || !xy.every(Number.isFinite)) throw new Error("Could not generate 2D coordinates.");
      targetH[i] = a.impHs ?? 0;
      return {id: crypto.randomUUID(), element, stereo: a.stereo==="cw" ? "@@" : a.stereo==="ccw" ? "@" : undefined, x: xy[0] * 40, y: -xy[1] * 40, charge: a.chg ?? 0, isotope: a.isotope || undefined, aromatic: aromaticAtoms.has(i), lonePairs: 0};
    });
    result.bonds = graph.bonds.map((item,i) => {
      const b = {...json.defaults.bond, ...item};
      const directional = b.bo === 2 && (b.stereo === "cis" || b.stereo === "trans");
      if (!directional && b.stereo && b.stereo !== "unspecified") throw new Error("Stereochemical bonds are not supported by this editor yet.");
      if (![1,2,3].includes(b.bo ?? 1)) throw new Error("This SMILES uses an unsupported bond type.");
      return {id: crypto.randomUUID(), ...(directional ? {directional:true} : {}), atomA: result.atoms[item.atoms[0]].id, atomB: result.atoms[item.atoms[1]].id, type: aromaticBonds.has(i) ? "aromatic" : b.bo === 3 ? "triple" : b.bo === 2 ? "double" : "single"};
    });
    const inferred = valenceMap(result);
    result.atoms.forEach((a,i) => { if (inferred.get(a.id)?.implicitH !== targetH[i]) a.hydrogenOverride = targetH[i]; });
    const check = toolkitMol(rdkit, result);
    try { if (check.get_smiles() !== mol.get_smiles()) throw new Error("The editor cannot preserve this SMILES faithfully. No changes were made."); } finally { check.delete(); }
    return result;
  } catch (error) {
    if (error instanceof Error && mol.get_num_atoms() <= 1500 && mol.get_num_bonds() <= 6000) {
      let image = "";
      try { image = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(mol.get_svg(420,220)); } catch { /* Canonical text still available. */ }
      throw new PreviewOnly(error.message,mol.get_smiles(),image);
    }
    throw error;
  } finally { mol.delete(); }
}
export function estimateLogD(logP: number, pH: number, pKa: number, kind: "acid" | "base") {
  if (![logP, pH, pKa].every(Number.isFinite) || pH < 0 || pH > 14 || pKa < -20 || pKa > 30) throw new Error("Enter pH from 0 to 14 and pKa from −20 to 30.");
  const exponent = kind === "acid" ? pH - pKa : pKa - pH;
  // Stable log10(1 + 10^x), even for extreme pKa inputs.
  return logP - Math.max(0, exponent) - Math.log10(1 + 10 ** -Math.abs(exponent));
}
