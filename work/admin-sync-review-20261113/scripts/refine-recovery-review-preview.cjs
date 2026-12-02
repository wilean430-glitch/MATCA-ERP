const fs=require('node:fs');
const file='scripts/preview-workspace-simplification-20261103.mjs';let s=fs.readFileSync(file,'utf8');
const edit=(a,b)=>{if(!s.includes(a))throw Error('Missing preview fragment: '+a);s=s.replace(a,b);};
edit('function FieldRecoveryPreview(){','function FieldRecoveryPreview({planOnly=false}){');
edit("[snap,setSnap]=React.useState(window.reviewFixtures.recoveryDemo);const route=", "[snap,setSnap]=React.useState(window.reviewFixtures.recoveryDemo);React.useEffect(()=>{const changed=()=>setSnap(structuredClone(window.reviewFixtures.recoveryDemo));window.addEventListener('matca:visit-recoveries-changed',changed);return()=>window.removeEventListener('matca:visit-recoveries-changed',changed);},[]);const route=");
edit('return <><div className="recovery-warning">Simulación local:', 'return <>{!planOnly&&<div className="recovery-warning">Simulación local:');
edit('<RecoveryBoard compact sellerId="cicero" onSnapshot={setSnap}/><section', '<RecoveryBoard compact sellerId="cicero" onSnapshot={setSnap}/>}<section');
// Close the conditional warning before the board and render both in a fragment.
edit('!planOnly&&<div className="recovery-warning">','!planOnly&&<><div className="recovery-warning">');
edit('onSnapshot={setSnap}/>}<section','onSnapshot={setSnap}/></>}<section');
edit('<RouteRecoveryPanel sellerId="cicero"', '{!planOnly&&<RouteRecoveryPanel sellerId="cicero"');
edit('stops={pending} visits={[]}/></>}', 'stops={pending} visits={[]}/>}</>}');
edit('<RecoveriesPage/><FieldRecoveryPreview/>','<RecoveriesPage/><FieldRecoveryPreview planOnly/>');
fs.writeFileSync(file,s);
const test='scripts/test-workspace-simplification-review.mjs';const t=fs.readFileSync(test,'utf8').replace(".review-cards>a').count(),3)",".review-cards>a').count(),4)");fs.writeFileSync(test,t);
