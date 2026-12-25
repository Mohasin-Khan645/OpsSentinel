import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let vite;
let canApproveRemediation;
let canManageOperationalSettings;
let canShowCancelAction;

before(async () => {
  vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  ({ canApproveRemediation, canManageOperationalSettings, canShowCancelAction } =
    await vite.ssrLoadModule('/src/features/remediationPermissions.ts'));
});

after(async () => {
  await vite?.close();
});

test('registered demo users cannot approve remediation or change operational security settings', async () => {
  assert.equal(canApproveRemediation([]), false);
  assert.equal(canManageOperationalSettings([]), false);
});

test('the Admin retains remediation approval and operational settings access', async () => {
  assert.equal(canApproveRemediation(['ADMIN']), true);
  assert.equal(canManageOperationalSettings(['ADMIN']), true);
});

test('admins can cancel another user’s pending proposal', async () => {
  assert.equal(
    canShowCancelAction(['ADMIN'], 'admin-subject', {
      requestedBy: 'other-subject',
      status: 'Pending approval',
    }),
    true,
  );
});

test('responders can cancel their own pending proposal', async () => {
  assert.equal(
    canShowCancelAction(['RESPONDER'], 'responder-subject', {
      requestedBy: 'responder-subject',
      status: 'Pending approval',
    }),
    true,
  );
});

test('responders cannot cancel another user’s pending proposal', async () => {
  assert.equal(
    canShowCancelAction(['RESPONDER'], 'responder-subject', {
      requestedBy: 'other-subject',
      status: 'Pending approval',
    }),
    false,
  );
});

test('approvers cannot cancel a pending proposal', async () => {
  assert.equal(
    canShowCancelAction(['APPROVER'], 'approver-subject', {
      requestedBy: 'other-subject',
      status: 'Pending approval',
    }),
    false,
  );
});

test('responders who are also approvers cannot cancel another user’s proposal', async () => {
  assert.equal(
    canShowCancelAction(['RESPONDER', 'APPROVER'], 'dual-role-subject', {
      requestedBy: 'other-subject',
      status: 'Pending approval',
    }),
    false,
  );
});

test('dual-role responders retain cancellation access to their own proposal', async () => {
  assert.equal(
    canShowCancelAction(['RESPONDER', 'APPROVER'], 'dual-role-subject', {
      requestedBy: 'dual-role-subject',
      status: 'Pending approval',
    }),
    true,
  );
});

test('cancellation remains hidden when a proposal is no longer pending', async () => {
  assert.equal(
    canShowCancelAction(['ADMIN'], 'admin-subject', {
      requestedBy: 'other-subject',
      status: 'Approved',
    }),
    false,
  );
});

test('registered demo users without application roles cannot cancel a proposal', async () => {
  assert.equal(
    canShowCancelAction([], 'demo-user-123', {
      requestedBy: 'demo-user-123',
      status: 'Pending approval',
    }),
    false,
  );
});
