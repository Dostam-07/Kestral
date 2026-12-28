'use strict';
const {scanSecrets}=require('./secrets');
function createPersonal(db,crypt) {
  function read(key,fallback) {
    const row=db.get('SELECT value_text FROM app_meta WHERE key=?',['personal.'+key]);
    return row?JSON.parse(crypt.decrypt(row.value_text)):fallback;
  }
  function write(key,data) {
    const json=JSON.stringify(data);
    if (Buffer.byteLength(json)>2*1024*1024) throw Error('Local storage limit reached for this collection.');
    db.run('INSERT OR REPLACE INTO app_meta(key,value_text) VALUES(?,?)',['personal.'+key,crypt.encrypt(json)]);
    db.schedulePersist();
    return data;
  }
  function bookmarks({name,url,remove}={}) {
    const items=read('bookmarks',[]);
    if (!name) return items;
    name=String(name).trim().slice(0,70);
    if (!name) throw Error('Give this bookmark a name.');
    const next=items.filter(item=>item.name.toLowerCase()!==name.toLowerCase());
    if (!remove) {
      const link=new URL(url);
      if (!['https:','http:'].includes(link.protocol) || link.username || link.password || !scanSecrets(url).clean)
        throw Error('Use a web link without credentials.');
      next.unshift({name,url:link.href});
    }
    return write('bookmarks',next);
  }
  return {read,write,bookmarks};
}
module.exports={createPersonal};
