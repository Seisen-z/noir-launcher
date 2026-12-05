import {test} from "node:test";
import assert from "node:assert/strict";
import {saveSyncAction} from "../src/save-sync-policy.mjs";
const base={local:"original",remoteHash:"original",remoteId:"head-a",state:{snapshotId:"head-a",fingerprint:"original",pending:false}};
test("first sync never silently overwrites different local and cloud progress",()=>{assert.equal(saveSyncAction({...base,local:"local-progress",state:null}),"conflict");assert.equal(saveSyncAction({...base,state:null}),"acknowledge");});
test("reinstall with missing local files restores the cloud copy",()=>{assert.equal(saveSyncAction({...base,local:"",state:null}),"restore");assert.equal(saveSyncAction({...base,local:""}),"restore");});
test("one-sided edits synchronize in the correct direction",()=>{assert.equal(saveSyncAction({...base,local:"played-offline"}),"upload");assert.equal(saveSyncAction({...base,remoteId:"head-b",remoteHash:"other-pc"}),"restore");assert.equal(saveSyncAction({...base,remoteId:null,remoteHash:null}),"upload");});
test("independent offline changes on two devices require a conflict choice",()=>{assert.equal(saveSyncAction({...base,local:"pc-a-new",remoteHash:"pc-b-new",remoteId:"head-b",state:{...base.state,pending:true}}),"conflict");assert.equal(saveSyncAction({...base,local:"same-new",remoteHash:"same-new",remoteId:"head-b"}),"acknowledge");});
test("no saves never creates an empty cloud backup",()=>{assert.equal(saveSyncAction({local:"",remoteHash:null,remoteId:null,state:null}),"empty");});
