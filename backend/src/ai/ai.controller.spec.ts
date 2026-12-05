import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import { AiController } from './ai.controller';
import { RolesGuard } from '../common/guards/roles.guard';
import { ROLES_KEY } from '../common/decorators/roles.decorator';

describe('AiController security', () => {
  it('restricts ingestRag endpoint to admin role via RolesGuard', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, AiController.prototype.ingestRag);
    expect(roles).toEqual(['admin']);

    const guard = new RolesGuard(new Reflector());
    const makeCtx = (role?: string) =>
      ({
        getHandler: () => AiController.prototype.ingestRag,
        getClass: () => AiController,
        switchToHttp: () => ({ getRequest: () => ({ user: role ? { id: '1', role } : undefined }) }),
      }) as any;

    expect(guard.canActivate(makeCtx('farmer'))).toBe(false);
    expect(guard.canActivate(makeCtx('buyer'))).toBe(false);
    expect(guard.canActivate(makeCtx('admin'))).toBe(true);
  });

  it('forwards authenticated caller identity when deleting a RAG conversation', async () => {
    const aiMlClient = {
      deleteRagConversation: jest.fn().mockResolvedValue({ success: true }),
    };
    const controller = new AiController(
      {} as any,
      aiMlClient as any,
      {} as any,
      {} as any,
    );

    await controller.deleteRagConversation('conv-42', {
      user: { id: 'farmer-7', role: 'farmer' },
    });

    expect(aiMlClient.deleteRagConversation).toHaveBeenCalledWith(
      'conv-42',
      'farmer-7',
      'farmer',
    );
  });

  it('propagates forbidden errors from aiMlClient', async () => {
    const aiMlClient = {
      deleteRagConversation: jest
        .fn()
        .mockRejectedValue(new ForbiddenException('Not authorized')),
    };
    const controller = new AiController(
      {} as any,
      aiMlClient as any,
      {} as any,
      {} as any,
    );

    await expect(
      controller.deleteRagConversation('conv-99', {
        user: { id: 'farmer-8', role: 'farmer' },
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
