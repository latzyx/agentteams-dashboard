import {describe,expect,it} from 'vitest';
import {readSoloDevLocation} from './solo-dev-location';
describe('workbench presentation deep-link',()=>{
 it('reads strict presentation and preserves old links',()=>{
  expect(readSoloDevLocation('#workbench/solo-dev?project=pytimeparse-edit-pilot&ticket=req-1')).toEqual({project:'pytimeparse-edit-pilot',ticket:'req-1'});
  expect(readSoloDevLocation('#workbench/solo-dev?project=pytimeparse-edit-pilot&ticket=req-1&view=drawer')).toEqual({project:'pytimeparse-edit-pilot',ticket:'req-1',presentation:'drawer'});
  expect(readSoloDevLocation('#workbench/solo-dev?project=pytimeparse-edit-pilot&ticket=req-1&view=workspace')).toEqual({project:'pytimeparse-edit-pilot',ticket:'req-1',presentation:'workspace'});
  expect(readSoloDevLocation('#workbench/solo-dev?project=pytimeparse-edit-pilot&ticket=req-1&view=unknown')).toEqual({project:'pytimeparse-edit-pilot',ticket:'req-1'});
 });
});
