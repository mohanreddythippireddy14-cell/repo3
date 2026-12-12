import {mkdir,copyFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const root=path.dirname(fileURLToPath(import.meta.url));
const output=path.join(root,'dist');
const assets=['index.html','about.html','style.css','app.mjs','planner.mjs','data.mjs','workspace.mjs','agent-runtime.mjs','agent-manifest.json','dayweave.network.json','dayweave-portable.network.json','links.json','favicon.svg','LICENSE','qa-responsive.html','qa-responsive.css','docs/agent-contract.md','docs/MCP-FACADE.md','docs/DEMO-SCRIPT.md'];
// This directory contains only reproducible output owned by this project.
await rm(output,{recursive:true,force:true});
for(const name of assets){
  await mkdir(path.dirname(path.join(output,name)),{recursive:true});
  await copyFile(path.join(root,name),path.join(output,name));
}
execFileSync('python3',[path.join(root,'package_source.py')],{cwd:root,stdio:'inherit'});
console.log(`Prepared ${assets.length} static assets and the complete source download for Dayweave. Deploy api/mcp.mjs and vercel.json alongside them.`);
