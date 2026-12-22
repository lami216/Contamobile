// Preserve the existing catalogue and historic document labels on upgrades.
// Older builds truncated two or more words during the first boot. Keep the
// migration marker for compatible state, but perform no lossy rename. Names
// already compacted by older releases are not guessed or rewritten.
export function shortenProductNames(state){
  if(state.compactProductNamesV1)return false;
  state.compactProductNamesV1=true;
  return true;
}
export function fitProductNames(root){
  for(const element of root.querySelectorAll('.warehouse-product-name,.pos-table-name strong,.pos-result-copy strong,.document-line-name strong')){
    element.style.fontSize='';element.title=element.textContent.trim();
    let size=parseFloat(getComputedStyle(element).fontSize);
    while(element.scrollWidth>element.clientWidth+1&&size>10){size-=.5;element.style.fontSize=size+'px'}
  }
}
