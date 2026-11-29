/* Shared browser/Node recipe planner and ingredient-search index. */
((root,factory)=>{
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.TerrariaPlanner=factory();
})(typeof window==='object'?window:globalThis,()=>{
  'use strict';
  // Bump when planner selection, normalization, or the index format changes.
  const SEARCH_INDEX_VERSION=2;
  // Match straight or curly apostrophes and omitted punctuation without changing item names.
  const searchText=s=>s.toLowerCase().replace(/['’]/g,'');
  function makePlanner(recipes){
    const byResult=new Map();
    for(const r of recipes){if(!byResult.has(r.r))byResult.set(r.r,[]);byResult.get(r.r).push(r)}
    const ingredientUseCount=new Map();
    for(const r of recipes)for(const pair of r.i||[]){const name=String(pair[0]);ingredientUseCount.set(name,(ingredientUseCount.get(name)||0)+1)}
    const reciprocalRoleCache=new WeakMap();
    const processedBuildForm=name=>/\b(?:Platform|Wall)$/.test(String(name));
    function reciprocalIngredient(recipe){
      const input=recipe.i||[];
      if(input.length!==1)return'';
      const ingredient=String(input[0][0]), ingredientQty=Math.max(1,Number(input[0][1])||1), resultQty=Math.max(1,Number(recipe.a)||1), result=String(recipe.r);
      const reverse=(byResult.get(ingredient)||[]).some(r=>{const ri=r.i||[];return ri.length===1&&String(ri[0][0])===result&&Math.max(1,Number(ri[0][1])||1)===resultQty&&Math.max(1,Number(r.a)||1)===ingredientQty});
      return reverse?ingredient:'';
    }
    function reciprocalRecipeRole(recipe){
      if(reciprocalRoleCache.has(recipe))return reciprocalRoleCache.get(recipe);
      const ingredient=reciprocalIngredient(recipe);
      if(!ingredient){reciprocalRoleCache.set(recipe,'');return''}
      const result=String(recipe.r), resultProcessed=processedBuildForm(result), ingredientProcessed=processedBuildForm(ingredient);
      let role='ambiguous';
      if(resultProcessed!==ingredientProcessed)role=resultProcessed?'forward':'inverse';
      else{
        const resultUses=ingredientUseCount.get(result)||0, ingredientUses=ingredientUseCount.get(ingredient)||0;
        if(resultUses!==ingredientUses)role=ingredientUses>resultUses?'forward':'inverse';
      }
      reciprocalRoleCache.set(recipe,role);return role;
    }
    const planningRecipes=name=>(byResult.get(name)||[]).filter(recipe=>{const role=reciprocalRecipeRole(recipe);return role!=='inverse'&&role!=='ambiguous'});
    const displayRecipes=name=>(byResult.get(name)||[]).filter(recipe=>reciprocalRecipeRole(recipe)!=='inverse');
    function addQty(map,name,qty){map.set(name,(map.get(name)||0)+qty)}
    function mergeLeaves(into,from){for(const [name,qty] of from)addQty(into,name,qty)}
    function totalQty(map){let n=0;for(const q of map.values())n+=q;return n}

    // Recipe selection must agree between the browser and the offline search index.
    const recipeOrder=(a,b)=>a<b?-1:a>b?1:0;
    function planItem(name,qty=1,stack=new Set(),depth=0){
      const options=planningRecipes(name);
      if(!options.length||depth>48)return{leaves:new Map([[name,qty]]),cycles:0,steps:0};
      if(stack.has(name))return{leaves:new Map(),cycles:1,steps:0,cycleTo:name};
      const next=new Set(stack);next.add(name);
      const candidates=[];let propagatedCycle='',cycleClosedHere=false;
      for(const recipe of options){
        const batches=Math.ceil(qty/Math.max(1,Number(recipe.a)||1));
        const leaves=new Map();let steps=1,cycleTo='';
        for(const pair of recipe.i||[]){
          const childName=String(pair[0]), childQty=Math.max(1,Number(pair[1])||1)*batches;
          const child=planItem(childName,childQty,next,depth+1);
          if(child.cycleTo){cycleTo=child.cycleTo;break}
          mergeLeaves(leaves,child.leaves);steps+=child.steps;
        }
        if(cycleTo){if(cycleTo===name)cycleClosedHere=true;else propagatedCycle=propagatedCycle||cycleTo;continue}
        candidates.push({leaves,cycles:0,steps,recipe});
      }
      if(!candidates.length){
        if(propagatedCycle&&!cycleClosedHere)return{leaves:new Map(),cycles:1,steps:0,cycleTo:propagatedCycle};
        return{leaves:new Map([[name,qty]]),cycles:0,steps:0};
      }
      candidates.sort((a,b)=>a.leaves.size-b.leaves.size||totalQty(a.leaves)-totalQty(b.leaves)||a.steps-b.steps||recipeOrder(String(a.recipe.s),String(b.recipe.s))||recipeOrder(JSON.stringify(a.recipe.i),JSON.stringify(b.recipe.i)));
      return candidates[0];
    }
    return {planItem,planningRecipes,displayRecipes};
  }
  function curatedSearchSignature(projects,items){
    return JSON.stringify(projects.map(p=>[p.name,...p.items.map(([id])=>items[id]?.name||id)]));
  }
  function buildIngredientIndex({recipes,nodes},projects,items){
    const {planItem}=makePlanner(recipes);
    const curatedByName=new Map(projects.map(p=>[p.name,p]));
    const rows=nodes.map(([name])=>{
      const curated=curatedByName.get(name);
      const leaves=curated?curated.items.map(([id])=>items[id]?.name||id):[...planItem(name).leaves.keys()];
      return [...new Set(leaves.map(name=>searchText(String(name))))].sort();
    });
    const names=[...new Set(rows.flat())].sort();
    const ids=new Map(names.map((name,i)=>[name,i]));
    return {v:SEARCH_INDEX_VERSION,curated:curatedSearchSignature(projects,items),
      names,rows:rows.map(row=>row.map(name=>ids.get(name)))};
  }
  return {makePlanner,searchText,curatedSearchSignature,buildIngredientIndex,SEARCH_INDEX_VERSION};
});
