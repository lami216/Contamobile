// Canonical mixed-account contract, ported from latest Windows party-access.
export const partyRoles=Object.freeze(['customer','supplier','trader']);
export function resolvePartyRole(party){
 if(!party)return null;
 const role=Object.hasOwn(party,'type')?party.type:party.partyType;
 if(role===undefined||role===null||role==='')return 'supplier';
 return partyRoles.includes(role)?role:null;
}
export const partySupports=(party,side)=>{const role=resolvePartyRole(party);return role==='trader'||role===side};
const pairs=Object.freeze({
 view:['customers.view','suppliers.view'],create:['customers.create','suppliers.create'],
 edit:['customers.edit','suppliers.edit'],delete:['customers.delete','suppliers.delete'],
 restore:['customers.edit','suppliers.edit'],'cash-post':['customers.collect','suppliers.pay'],
 'cash-edit':['customers.collect.edit','suppliers.pay.edit'],'cash-delete':['customers.collect.delete','suppliers.pay.delete']
});
export function partyCapabilities(role,action){
 if(!partyRoles.includes(role))return ['party.invalid'];
 if(action==='opening')return role==='trader'?['party.opening.manage','customers.edit','suppliers.edit']:['party.opening.manage'];
 const pair=pairs[action];return pair?role==='trader'?[...pair]:[pair[role==='customer'?0:1]]:['party.invalid'];
}
export const canParty=(role,action,can)=>partyCapabilities(role,action).every(cap=>cap!=='party.invalid'&&can(cap));
export function partyGate(role,action){const caps=partyCapabilities(role,action);return caps.length===1?caps[0]:caps}
export function partySingular(role){return role==='trader'?'تاجر':role==='customer'?'عميل':'مورد'}
export function partyPlural(role){return role==='trader'?'التجار':role==='customer'?'العملاء':'الموردون'}
