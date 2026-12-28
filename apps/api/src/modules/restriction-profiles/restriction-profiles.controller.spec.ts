import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { RequestOriginGuard } from '../../common/guards/request-origin.guard';
import { StaffAuthGuard, type StaffRequest } from '../auth/staff-auth.guard';
import { StaffRoleGuard } from '../auth/staff-role.guard';
import { RestrictionProfilesController } from './restriction-profiles.controller';
import type { RestrictionProfilesService } from './restriction-profiles.service';

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';

function staffReq(roles: ('SYS' | 'NET' | 'TCH')[], id = 'actor-1') {
  return {
    user: { id, username: 'staff', roles },
  } as unknown as StaffRequest;
}

describe('RestrictionProfilesController', () => {
  const service = {
    listForStaff: jest.fn(),
    getById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    archive: jest.fn(),
  };

  let controller: RestrictionProfilesController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new RestrictionProfilesController(
      service as unknown as RestrictionProfilesService,
    );
  });

  it('attaches RequestOriginGuard -> StaffAuthGuard -> StaffRoleGuard on all routes', () => {
    const handlers = [
      'list',
      'detail',
      'create',
      'update',
      'archive',
      'approve',
    ] as const;
    for (const handler of handlers) {
      const descriptor = Object.getOwnPropertyDescriptor(
        RestrictionProfilesController.prototype,
        handler,
      );
      const guards: unknown = Reflect.getMetadata(
        GUARDS_METADATA,
        descriptor?.value as object,
      );
      expect(guards).toEqual([
        RequestOriginGuard,
        StaffAuthGuard,
        StaffRoleGuard,
      ]);
    }
  });

  it('parses optional status query and delegates list/detail', async () => {
    service.listForStaff.mockResolvedValue([]);
    await controller.list(staffReq(['SYS']), 'inactive');
    expect(service.listForStaff).toHaveBeenCalledWith({
      roles: ['SYS'],
      userId: 'actor-1',
      scopeId: undefined,
      statusFilter: 'INACTIVE',
    });

    expect(() => controller.list(staffReq(['SYS']), 'ARCHIVED')).toThrow(
      BadRequestException,
    );

    service.getById.mockResolvedValue({ id: PROFILE_ID });
    await controller.detail(staffReq(['TCH']), PROFILE_ID);
    expect(service.getById).toHaveBeenCalledWith({
      id: PROFILE_ID,
      roles: ['TCH'],
      userId: 'actor-1',
      scopeId: undefined,
    });
  });

  it('validates create and update payloads before delegating to the service', async () => {
    service.create.mockResolvedValue({ id: PROFILE_ID });
    await controller.create(staffReq(['SYS'], 'sys-1'), {
      name: 'Exam Mode',
      scopeIds: [PROFILE_ID],
      blockedDomains: ['youtube.com'],
      allowedDomains: [],
    });
    expect(service.create).toHaveBeenCalledWith({
      actorUserId: 'sys-1',
      input: {
        name: 'Exam Mode',
        scopeIds: [PROFILE_ID],
        blockedDomains: ['youtube.com'],
        allowedDomains: [],
      },
    });

    expect(() => controller.create(staffReq(['SYS']), null)).toThrow(
      BadRequestException,
    );
    expect(() =>
      controller.create(staffReq(['SYS']), {
        name: '   ',
        blockedDomains: [],
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      controller.create(staffReq(['SYS']), {
        name: 'Bad Mode',
        defaultMode: 'DENY_ALL',
        blockedDomains: [],
      }),
    ).toThrow(BadRequestException);

    expect(() => controller.update(staffReq(['SYS']), PROFILE_ID, {})).toThrow(
      BadRequestException,
    );

    service.update.mockResolvedValue({ id: PROFILE_ID });
    await controller.update(staffReq(['SYS'], 'sys-1'), PROFILE_ID, {
      blockedDomains: ['tiktok.com'],
    });
    expect(service.update).toHaveBeenCalledWith({
      id: PROFILE_ID,
      actorUserId: 'sys-1',
      input: { blockedDomains: ['tiktok.com'] },
    });

    service.archive.mockResolvedValue({ id: PROFILE_ID, archived: true });
    await controller.archive(staffReq(['SYS'], 'sys-1'), PROFILE_ID);
    expect(service.archive).toHaveBeenCalledWith({
      id: PROFILE_ID,
      actorUserId: 'sys-1',
    });
  });
});
