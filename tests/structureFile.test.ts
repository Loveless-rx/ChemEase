import test from "node:test";
import assert from "node:assert/strict";
import init from "@rdkit/rdkit";
import {structureEntries,openEntry} from "../src/engine/structureFile";
import {buildChemicalFile} from "../src/engine/chemicalFiles";
const kit=init();
test("mixed SDF preserves blank titles, stereo, isotope and charge",async()=>{
 const r=await kit;
 const examples=["C[C@@H](O)C(=O)O","C/C=C\\C","[13CH3][NH3+].[Cl-]"];
 const records=examples.map((s,i)=>{
   const mol=r.get_mol(s)!;
   try{ mol.set_new_coords();return (i?mol.get_v3Kmolblock():mol.get_molblock())+">  <NAME>\nEntry "+i+"\n\n$$$$\n"; }finally{mol.delete();}
 });
 const list=structureEntries("mixed.SDF",records.join("").replaceAll("\n","\r\n"));
 assert.equal(list.length,3);
 for(const [i,entry] of list.entries()){
   assert.equal(entry.name,"Entry "+i);
   const mol=r.get_mol(examples[i])!;
   try{assert.equal(openEntry(r,entry).smiles,mol.get_smiles());}finally{mol.delete();}
 }
});
test("table headers, quoted names, multi-SMILES, exports and JSON coordinates",async()=>{
 const r=await kit;
 const entries=structureEntries("library.csv",'\uFEFFname,CanonicalSMILES\n"one, two",CCO\nother,CCC');
 assert.equal(entries[0].name,"one, two");
 const {m}=openEntry(r,entries[0]);
 const csv=buildChemicalFile(r,m,"csv").text+'\n"Export application","ChemEase"\n"Exported by","Demo"';
 assert.equal(structureEntries("results.csv",csv).length,1);
 assert.equal(structureEntries("library.tsv","smiles\tname\nCCO\tEtOH")[0].name,"EtOH");
 assert.equal(structureEntries("set.smi","# header\nCCO A\nCCC B")[1].value,"CCC");
 assert.deepEqual(JSON.parse(JSON.stringify(openEntry(r,structureEntries("test.json",JSON.stringify(m))[0]).m.atoms)),JSON.parse(JSON.stringify(m.atoms)));
 assert.throws(()=>openEntry(r,structureEntries("bad.mol","CCO")[0]));
 assert.throws(()=>structureEntries("sample.csv","name,value\nfoo,1"));
 assert.throws(()=>structureEntries("bad.txt","C\n".repeat(1001)));
});
