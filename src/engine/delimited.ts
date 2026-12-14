export function csvRecords(text:string,delimiter=","):string[][] {
  const rows:string[][]=[];let fields:string[]=[],value="",quoted=false,closed=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){value+='"';i++;}else{quoted=false;closed=true;}}else value+=c;continue;}
    if(c==='"'){if(value||closed)throw new Error("Invalid CSV quoting. Quote the whole field and double embedded quotes.");quoted=true;}
    else if(c===delimiter||c==='\n'||c==='\r'){fields.push(value);value="";closed=false;if(c!==delimiter){if(c==='\r'&&text[i+1]==='\n')i++;if(fields.some(f=>f.trim()))rows.push(fields);fields=[];}}
    else{if(closed)throw new Error("Unexpected text after a quoted CSV field.");value+=c;}
  }
  if(quoted)throw new Error("CSV contains an unclosed quoted field.");
  fields.push(value);if(fields.some(f=>f.trim()))rows.push(fields);return rows;
}
