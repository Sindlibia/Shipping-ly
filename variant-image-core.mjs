// Finds the picture of a selected colour/variant and cross-fades the product gallery to it.
const FIELDS=['image','imageUrl','image_url','skuImage','sku_image','imgUrl','picUrl','valueImage','propImage'];
const direct=source=>{for(const field of FIELDS){const value=source?.[field];if(typeof value==='string'&&value.trim())return value.trim()}return ''};
const list=value=>Array.isArray(value)?value:[];

// The source often puts colour photos on the property value, not on the SKU itself.
export function variantImageUrl(variant,product){
  if(!variant)return '';
  const own=direct(variant);
  if(own)return own;
  const ids=new Set(list(variant.valueIds).map(String));
  const names=new Set(Object.values(variant.variantSpecs||{}).map(value=>String(value).trim()));
  const properties=[product?.skuDetails?.properties,product?.originalProduct?.properties,product?.properties].map(list).find(items=>items.length)||[];
  for(const property of properties){
    for(const value of list(property.valuesList||property.valueList)){
      const id=String(value?.valueId??value?.id??'');
      const matches=(id&&(ids.has(`${property.propId}:${id}`)||ids.has(id)))||[value?.valueNameEn,value?.valueName,value?.name].some(name=>name&&names.has(String(name).trim()));
      const url=matches?direct(value):'';
      if(url)return url;
    }
  }
  return '';
}

let latest=0;
export async function showGalleryImage(gallery,dots,url,{onZoom}={}){
  if(!gallery||!url)return false;
  const request=++latest, doc=gallery.ownerDocument;
  let image=[...gallery.querySelectorAll('img')].find(item=>item.getAttribute('src')===url||item.src===url);
  const added=!image;
  if(added){image=doc.createElement('img');image.referrerPolicy='no-referrer';image.src=url;image.alt='صورة الخيار المحدد';if(onZoom)image.onclick=()=>onZoom(url)}
  try{await image.decode()}catch(_){if(added||!image.complete||!image.naturalWidth)return false}
  if(request!==latest)return false;
  const wrapper=gallery.parentElement;
  wrapper.querySelectorAll('.gallery-fade').forEach(node=>node.remove());
  const box=gallery.getBoundingClientRect();
  const current=[...gallery.querySelectorAll('img')].find(item=>Math.abs(item.getBoundingClientRect().left-box.left)<box.width/2);
  if(added&&!image.isConnected){
    gallery.appendChild(image);
    if(dots){const dot=doc.createElement('div');dot.className='gallery-dot';dots.appendChild(dot)}
  }
  if(current&&current!==image){
    // A copy of the old picture stays on top and fades away over the new one.
    const ghost=current.cloneNode();ghost.className='gallery-fade';ghost.alt='';ghost.removeAttribute('loading');
    wrapper.appendChild(ghost);
    ghost.addEventListener('animationend',()=>ghost.remove());
    setTimeout(()=>ghost.remove(),600);
  }
  gallery.scrollBy({left:image.getBoundingClientRect().left-gallery.getBoundingClientRect().left,behavior:'instant'});
  return true;
}

const propertiesOf=product=>[product?.skuDetails?.properties,product?.originalProduct?.properties,product?.properties].map(list).find(items=>items.length)||[];

// One card per distinct photo (or per colour when the source sent no photo), so colours can be compared side by side.
export function colorChoices(variants,product){
  const choices=new Map();
  const colour=propertiesOf(product).find(property=>/color|colour|颜色|顏色|لون/i.test(`${property.propName||''} ${property.propNameEn||''}`));
  list(variants).forEach((variant,index)=>{
    const url=variantImageUrl(variant,product);
    const colourId=colour&&list(variant.valueIds).map(String).find(id=>id.startsWith(`${colour.propId}:`));
    const key=url||colourId||`variant-${index}`;
    if(!choices.has(key))choices.set(key,{url,name:'',variants:[]});
    choices.get(key).variants.push(variant);
  });
  for(const choice of choices.values()){
    // The name is the property value that every variant with this photo has in common.
    const shared=list(choice.variants[0].valueIds).map(String).filter(id=>choice.variants.every(variant=>list(variant.valueIds).map(String).includes(id)));
    const names=[];
    for(const property of propertiesOf(product))for(const value of list(property.valuesList||property.valueList)){
      const id=String(value?.valueId??value?.id??'');
      if(shared.includes(`${property.propId}:${id}`))names.push({name:value.valueNameEn||value.valueName||value.name||'',photo:Boolean(direct(value))});
    }
    choice.name=(names.find(item=>item.photo)||names[0])?.name||'';
  }
  return [...choices.values()];
}

// Keeps the chosen size when switching colour: the variant sharing the most option values with the current one.
export function closestVariant(candidates,current){
  const ids=new Set(list(current?.valueIds).map(String));
  const common=variant=>list(variant.valueIds).filter(id=>ids.has(String(id))).length;
  return list(candidates).reduce((best,variant)=>!best||common(variant)>common(best)?variant:best,null);
}

// Text for a size chip: only the option values that differ between variants sharing one photo.
export function sizeLabel(variant,siblings,product){
  const common=id=>siblings.every(item=>list(item.valueIds).map(String).includes(id));
  const names=[];
  for(const id of list(variant?.valueIds).map(String)){
    if(common(id))continue;
    for(const property of propertiesOf(product))for(const value of list(property.valuesList||property.valueList))
      if(`${property.propId}:${value?.valueId??value?.id}`===id)names.push(value.valueNameEn||value.valueName||value.name||'');
  }
  return names.filter(Boolean).join(' / ');
}

// All pictures the source sent for a product: gallery, options, then description.
export function allImageUrls(variants,product){
  return [...new Set([...list(product?.images),product?.image,...list(variants).map(variant=>variantImageUrl(variant,product)),
    ...propertiesOf(product).flatMap(property=>list(property.valuesList||property.valueList).map(direct)),...list(product?.descriptionImages)]
    .map(value=>typeof value==='string'?value:direct(value)||value?.url||'').filter(Boolean))];
}
