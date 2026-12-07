import {CarryMotion} from '../../console-build/client/tests/fixtures/retired-lab/carryMotion';
const original=CarryMotion.prototype.update;
CarryMotion.prototype.update=function(id,item,seen) {
 const n=this.events.length;
 original.call(this,id,item,seen);
 if (item.t>=20&&item.t<=34&&id===30)console.log('item',id,item);
 if(this.events.length>n)console.log('event',this.events.slice(n),'current',item);
};
await import('../persistence-reid-20261207/replay');
