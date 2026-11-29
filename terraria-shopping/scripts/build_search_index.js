'use strict';

const {readFileSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const {parseArgs,isDeepStrictEqual}=require('node:util');
const {runInNewContext}=require('node:vm');
const {buildIngredientIndex}=require('../recipe-planner.js');
const root=join(__dirname,'..');
const recipeFile=join(root,'data.generated.js');
const prefix='window.TERRARIA_RECIPE_DATA=';
const enrichmentFiles=['enrichment-core.js','enrichment-projects.js',
  ...[1,2,3,4].map(n=>`enrichment-items-${n}.js`)];

function parsePayload(input){
  const match=/^\s*window\.TERRARIA_RECIPE_DATA\s*=\s*(\{[\s\S]*\})\s*;\s*$/.exec(input);
  if(!match)throw new Error('Unexpected recipe-data wrapper');
  const data=JSON.parse(match[1]);
  if(!Array.isArray(data.nodes)||!Array.isArray(data.recipes)||typeof data.generatedAt!=='string')
    throw new Error('Missing recipe graph or generation timestamp');
  return data;
}

function enrich(){
  const window={};
  for(const file of enrichmentFiles)runInNewContext(readFileSync(join(root,file),'utf8'),{window},{filename:file});
  const e=window.TERRARIA_ENRICHMENT;
  if(!Array.isArray(e?.projects)||!e?.items)throw new Error('Missing curated search inputs');
  return e;
}

function sameData(a,b){
  const {generatedAt: aTimestamp,...aData}=a;
  const {generatedAt: bTimestamp,...bData}=b;
  return isDeepStrictEqual(aData,bData);
}

function finalizePayload(current,e,previous=null){
  const graph=parsePayload(current);
  graph.searchIngredients=buildIngredientIndex(graph,e.projects,e.items);
  // Keep both the published bytes and date if the final graph and index are unchanged.
  if(previous!==null&&sameData(parsePayload(previous),graph))return previous;
  return prefix+JSON.stringify(graph)+';\n';
}

if(require.main===module){
  const {values}=parseArgs({options:{check:{type:'boolean'},previous:{type:'string'}}});
  if(values.check&&values.previous)throw new Error('Use either --check or --previous');
  const data=readFileSync(recipeFile,'utf8'), e=enrich();
  if(values.check){
    const current=parsePayload(data);
    const expected=buildIngredientIndex(current,e.projects,e.items);
    if(!isDeepStrictEqual(current.searchIngredients,expected))
      throw new Error('Ingredient search index is stale; run terraria-shopping/scripts/build_search_index.js');
    console.log(`Ingredient search index verified: ${expected.rows.length} rows`);
  }else{
    const previous=values.previous?readFileSync(values.previous,'utf8'):null;
    const generated=finalizePayload(data,e,previous);
    if(data!==generated)writeFileSync(recipeFile,generated);
  }
}
module.exports={parsePayload,finalizePayload};
