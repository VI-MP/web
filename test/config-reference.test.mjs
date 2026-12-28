import test from "node:test";
import assert from "node:assert/strict";
import { validateCatalog, filterEntries, entryId } from "../public/config.js";
const entry=(scope,key,group,status="active")=>({scope,key,group,status,default:"false",type:"boolean",description:"Synthetic QA example",example:"set synthetic false",reload:"Restart"});
const server=entry("server.cfg","synthetic_server","Networking"), client=entry("vimp.ini","synthetic_client","Interface"), planned=entry("server.cfg","synthetic_future","Networking","planned");
const stable={version:"1.2.3",channel:"stable",entries:[server,client]}, beta={version:"1.2.4-beta.1",channel:"beta",entries:[server,client,planned]};
const catalog={schemaVersion:1,releases:[stable,beta]};
test("accepts exact multi-release and single version schemas",()=>{
 assert.deepEqual(validateCatalog(catalog),[stable,beta]);
 assert.deepEqual(validateCatalog({schemaVersion:1,...stable}),[{schemaVersion:1,...stable}]);
});
test("search, scope, category and status combine",()=>{
 assert.deepEqual(filterEntries(beta.entries,"server.cfg","Networking","active","SYNTHETIC example"),[server]);
 assert.deepEqual(filterEntries(beta.entries,"server.cfg","Networking","planned",""),[planned]);
 assert.deepEqual(filterEntries(beta.entries,"vimp.ini","all","all","client"),[client]);
 assert.deepEqual(filterEntries(beta.entries,"all","all","all","notfound"),[]);
});
test("rejects duplicates, unapproved fields and internal/automatic values",()=>{
 for(const invalid of [
   {...catalog,extra:"secret"},
   {schemaVersion:1,releases:[{...stable,source:"private"}]},
   {schemaVersion:1,releases:[stable,stable]},
   {schemaVersion:1,releases:[{...stable,entries:[server,server]}]},
   {schemaVersion:1,releases:[{...stable,entries:[{...server,source:"private.cpp"}]}]},
   {schemaVersion:1,releases:[{...stable,entries:[{...server,status:"internal"}]}]},
   {schemaVersion:1,releases:[{...stable,entries:[{...server,status:"automatic"}]}]},
   {schemaVersion:1,releases:[{...stable,entries:[{...server,default:null}]}]},
   {schemaVersion:1,releases:[{...stable,entries:[]}]}
 ])assert.throws(()=>validateCatalog(invalid));
});
test("same key in separate files has unique shareable anchors",()=>assert.notEqual(entryId(server),entryId({...server,scope:"vimp.ini"})));
