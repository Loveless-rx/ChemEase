import { useEffect, useRef, useState } from "react";
import { Modal } from "../common/Modal";
import { Icon } from "../common/Icon";
import { loadRDKit } from "../../engine/rdkit";
import { PreviewOnly } from "../../engine/toolkit";
import { structureEntries, openEntry, fileTypes, maxBytes, type Entry } from "../../engine/structureFile";
import type { Molecule } from "../../models/Molecule";
import { useMoleculeStore, fingerprint } from "../../store/moleculeStore";
import { useUIStore } from "../../store/chemUIStore";
import { analyzeMolecule } from "../../engine/analysis";
export function SmilesDialog({onClose}: {onClose: () => void}) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [candidate, setCandidate] = useState<{m: Molecule; smiles: string} | null>(null);
  const [readonlyMol,setReadonlyMol] = useState<PreviewOnly | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [entries,setEntries]=useState<Entry[]>([]);
  const [index,setIndex]=useState(0);
  const reset=()=>{setCandidate(null);setReadonlyMol(null);setError("");};
  const change=(value:string)=>{revision.current++;setText(value);setEntries([]);reset();};
  const preview=async(entry:Entry,fromFile=false)=>{
    const version=++revision.current;
    reset();setBusy(true);
    if(fromFile){setText("");setName(entry.name);}
    try {
      const result=openEntry(await loadRDKit(),entry);
      if(!alive.current || version!==revision.current)return;
      setCandidate(result);
      if(fromFile)setText(result.smiles);
    } catch(e){
      if(!alive.current || version!==revision.current)return;
      if(e instanceof PreviewOnly)setReadonlyMol(e);
      else setError(e instanceof Error ? e.message : "Could not convert structure.");
    } finally {if(alive.current)setBusy(false);}
  };
  const readFile=async(file:File)=>{
    change("");setName("");setBusy(true);
    const version=revision.current;
    try{
      if(file.size>maxBytes)throw Error("Choose a file up to 2 MB.");
      const records=structureEntries(file.name,await file.text());
      if(!alive.current || version!==revision.current)return;
      setEntries(records);setIndex(0);
      await preview(records[0],true);
    }catch(e){if(alive.current && version===revision.current)setError((e as Error).message);}
    finally{if(alive.current)setBusy(false);}
  };
  return <Modal title="Import molecule" onClose={onClose}>
    <div className="dialog-body smiles-import">
      <div className="structure-file">
        <button className="secondary" disabled={busy} onClick={()=>fileInput.current?.click()}><Icon name="folder" size={16}/>Open structure file</button>
        <span>MOL / SDF · SMILES · CSV / TSV · ChemEase JSON</span>
        <small>Up to 2 MB · MOL and SDF open as new 2D drawings. Original coordinates and data fields are excluded.</small>
        <input ref={fileInput} className="sr-only" aria-label="Choose structure file" type="file" accept={fileTypes} disabled={busy} onChange={e=>{
          const file=e.target.files?.[0];e.target.value="";if(file)void readFile(file);
        }}/>
      </div>
      {entries.length>1 && <label>Structure {index+1} of {entries.length}
        <select disabled={busy} value={index} onChange={e=>{const i=Number(e.target.value);setIndex(i);void preview(entries[i],true);}}>
          {entries.map((entry,i)=><option key={i} value={i}>{i+1} · {entry.name}</option>)}
        </select>
      </label>}
      <label>Molecule name <input disabled={busy} value={name} maxLength={120} onChange={e => {setName(e.target.value);}} placeholder="Optional name" /></label>
      <label>SMILES <textarea disabled={busy} value={text} maxLength={10000} onChange={e => change(e.target.value)} placeholder="e.g. CC(=O)Oc1ccccc1C(=O)O" spellCheck={false} rows={3} /></label>
      <div className="smiles-examples">Try {[["Ethanol","CCO"],["Aspirin","CC(=O)Oc1ccccc1C(=O)O"],["Caffeine","Cn1c(=O)c2c(ncn2C)n(C)c1=O"]].map(([label,value]) => <button disabled={busy} key={label} onClick={() => change(value)}>{label}</button>)}</div>
      {error && <p className="chemistry-error" role="alert">{error}</p>}
      {readonlyMol && <section className="notice" role="status" style={{overflowWrap:"anywhere"}}><strong>Valid SMILES - View only</strong>
        {readonlyMol.image && <img src={readonlyMol.image} alt="Validated molecular structure" style={{display:"block",width:"100%",background:"white",borderRadius:8,marginBlock:10}}/>}
        <code>{readonlyMol.canonical}</code><p>{readonlyMol.message}</p></section>}
      {candidate && <div className="smiles-preview" role="status"><Icon name="check" size={18}/><div><strong>{candidate.smiles?"Structure ready":"Editable draft · SMILES unavailable"}</strong><p>{candidate.m.atoms.length} drawn atoms · {candidate.m.bonds.length} bonds · {analyzeMolecule(candidate.m).formula}</p><code>{candidate.smiles}</code></div></div>}
      <p className="notice">Double-bond geometry follows the drawing. Select a stereocentre to invert or clear its configuration. Import replaces the canvas and can be undone.</p>
    </div>
    <div className="dialog-actions">
      <button className="secondary" onClick={()=>void preview(entries[index] ?? {kind:"smiles",value:text,name})} disabled={busy || !text.trim()}>{busy ? "Converting…" : "Validate SMILES"}</button>
      <button className="primary" disabled={!candidate || busy} onClick={() => {
        if (!candidate) return;
        const state = useMoleculeStore.getState();
        if (state.molecule.atoms.length && fingerprint(state.molecule) !== state.savedFingerprint && !window.confirm("Replace the current unsaved structure? You can undo this change.")) return;
        useMoleculeStore.getState().replace({...candidate.m,metadata:{...candidate.m.metadata,name:name.trim() || candidate.m.metadata.name}});
        useUIStore.getState().notify("Molecule imported. You can edit, analyze or export the structure.");
        onClose();
      }}>Open in editor <Icon name="arrow" size={16}/></button>
    </div>
  </Modal>;
}
