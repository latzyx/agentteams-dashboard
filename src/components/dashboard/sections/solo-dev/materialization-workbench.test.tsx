import '@testing-library/jest-dom/vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {materializationFixture} from '@/lib/solo-dev-materialization.test-fixture';
import {MaterializationWorkbench} from './materialization-workbench';
afterEach(cleanup);
describe('V11 typed provenance workbench',()=>{
 it('shows actual original source and baseline, model choice, separate deterministic candidate and independent tests',()=>{
  const record=materializationFixture();render(<MaterializationWorkbench record={record} canRate={false} onRate={vi.fn()}/>);
  expect(screen.getByText(/下一步冻结证据、独立具名审核/)).toBeVisible();expect(screen.getByText(/^实际选择：按受信规则使用 Fraction 精确累计/)).toBeVisible();expect(screen.getByText(/本工具未执行测试或发布/)).toBeVisible();expect(screen.getByText('3/8')).toBeVisible();expect(screen.getByText('8/8')).toBeVisible();expect(screen.getByText(record.materialization!.receipt!.headSha)).toBeVisible();
  fireEvent.click(screen.getByRole('tab',{name:'源码与实际差异'}));expect(screen.getByText('实际受信规则产物')).toBeVisible();expect(screen.getByText('+fixed()')).toBeVisible();expect(screen.getByText('-old()')).toBeVisible();expect(screen.getByText('新生成候选提交')).toBeVisible();
  fireEvent.click(screen.getByRole('tab',{name:'调用链路'}));const chain=screen.getByRole('region',{name:'Controller 实际调用链'});expect(within(chain).getByRole('button',{name:/查看调用 受信代码生成完成/})).toBeVisible();
 });
 it('does not show candidate, diff or test success when model chooses human',()=>{
  render(<MaterializationWorkbench record={materializationFixture('human')} canRate={false} onRate={vi.fn()}/>);expect(screen.getByText(/停止并转人工/)).toBeVisible();expect(screen.getByText(/尚未收到实际生成工具回执/)).toBeVisible();expect(screen.queryByText('8/8')).not.toBeInTheDocument();fireEvent.click(screen.getByRole('tab',{name:'源码与实际差异'}));expect(screen.getByText(/尚未取得真实差异文本/)).toBeVisible();expect(screen.queryByText('实际受信规则产物')).not.toBeInTheDocument();
 });
});
