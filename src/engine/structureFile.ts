import type { MainModule } from "@rdkit/rdkit";
import { csvRecords } from "./delimited";
import { parseMolecule } from "../utils/storage";
import { importSmiles, calculateToolkit } from "./toolkit";

export const fileTypes=".mol,.mdl,.sdf,.sd,.smi,.smiles,.can,.ism,.usm,.txt,.csv,.tsv,.tab,.json";
export const maxBytes=2_000_000;
export type Entry={name:string;kind:"mol"|"smiles"|"json";value:string};

export function structureEntries(filename:string, raw:string):Entry[]{
  if(new TextEncoder().encode(raw).length>maxBytes) throw Error("Choose a file up to 2 MB.");
  const text=raw.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
  const extension=filename.slice(filename.lastIndexOf(".")).toLowerCase();
  const base=filename.slice(0,-extension.length);
  if(!fileTypes.split(",").includes(extension)) throw Error("Unsupported file. Try MOL, SDF or a SMILES table.");
  if(!text.trim() || text.includes("\0")) throw Error("Choose a non-empty text structure file.");
  const entries:Entry[]=[];
  function add(kind:Entry["kind"],value:string,name=""){
    if(entries.length>=1000) throw Error("Choose up to 1,000 structures at once.");
    entries.push({kind,value,name:(name.trim() || (entries.length ? base+" "+(entries.length+1) : base)).slice(0,120)});
  }
  if(extension===".json"){
    const graph=parseMolecule(text);
    add("json",text,graph.metadata.name);
  } else if([".mol",".mdl",".sd",".sdf"].includes(extension)){
    // A blank first line is a valid MDL title. Never trim a mol block.
    for(const block of text.split(/^\$\$\$\$[ \t]*(?:\n|$)/m)){
      if(!block.trim()) continue;
      const title=block.split("\n",1)[0].trim();
      const name=block.match(/^>[^\n]*<(?:NAME|TITLE|MOL_NAME|PUBCHEM_IUPAC_NAME)>[^\n]*\n([^\n]+)/im)?.[1];
      add("mol",block,name || title);
    }
  } else if([".csv",".tsv",".tab"].includes(extension)){
    const rows=csvRecords(text,extension===".csv"?",":"\t");
    const keys=rows.shift()?.map(k=>k.toLowerCase().replace(/[\s_-]/g,""))??[];
    const field=(names:string[])=>names.map(k=>keys.indexOf(k)).find(i=>i>=0)??-1;
    const col=field(["isomericsmiles","smiles","canonicalsmiles","connectivitysmiles"]);
    const name=field(["name","title","compoundname","id","cid"]);
    if(col<0) throw Error("Include a SMILES column and optionally a name column.");
    for(const row of rows){
      if(row[0]==="Export application" && row[1]==="ChemEase") break;
      if(row.length!==keys.length) throw Error("Check the number of columns in the table.");
      add("smiles",row[col].trim(),row[name]);
    }
  } else {
    for(const line of text.split("\n")){
      const value=line.trim();
      if(!value || value.startsWith("#")) continue;
      const [smiles,...name]=value.split(/\s+/);
      if(!entries.length && /^smiles$/i.test(smiles)) continue;
      add("smiles",smiles,name.join(" "));
    }
  }
  if(!entries.length) throw Error("No molecule entries found.");
  return entries;
}

export function openEntry(kit:MainModule,entry:Entry){
  if(entry.kind==="json"){
    const m=parseMolecule(entry.value);
    try {return {m,smiles:calculateToolkit(kit,m).smiles};} catch {return {m,smiles:""};}
  }
  let smiles=entry.value;
  if(entry.kind==="mol"){
    const block=entry.value;
    if(!/V[23]000\s*$/.test(block.split("\n",4)[3]??"") || (block.match(/^M {2}END[ \t]*$/gm)?.length??0)!==1)
      throw Error("Check the MOL header, M  END line and SDF record separators.");
    if(/M {2}V30 BEGIN (?:COLLECTION|SGROUP)|^M {2}STY/m.test(block))
      throw Error("Enhanced stereo groups and substance groups require a simpler MOL representation.");
    const mol=kit.get_mol(block.slice(0,block.indexOf("\nM  END")+7)+"\n");
    if(!mol || !mol.is_valid()){mol?.delete();throw Error("Could not read this MOL record. Check atoms, charges and bonds.");}
    try {smiles=mol.get_smiles();} finally {mol.delete();}
  }
  const m=importSmiles(kit,smiles,entry.name);
  return {m,smiles:calculateToolkit(kit,m).smiles};
}
