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
  if(added){image=doc.createElement('img');image.src=url;image.alt='صورة الخيار المحدد';if(onZoom)image.onclick=()=>onZoom(url)}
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
