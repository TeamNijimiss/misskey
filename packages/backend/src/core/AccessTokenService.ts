/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { MiAccessToken, MiAuthSession, MiUser } from '@/models/_.js';
import { IdService } from '@/core/IdService.js';
import { RoleService } from '@/core/RoleService.js';

type TokenData = Pick<MiAccessToken, 'token' | 'hash'> &
	Partial<Pick<MiAccessToken, 'session' | 'name' | 'description' | 'iconUrl' | 'permission'>>;

@Injectable()
export class AccessTokenService {
	constructor(
		@Inject(DI.db)
		private db: DataSource,
		private roleService: RoleService,
		private idService: IdService,
	) {}

	/** 上限で新規発行を拒否した場合は false。旧アプリの既存トークンは枠を消費せず再利用する。 */
	public async issue(userId: MiUser['id'], data: TokenData, legacySession?: MiAuthSession): Promise<boolean> {
		const { accessTokenLimit } = await this.roleService.getUserPolicies(userId);
		return this.db.transaction('READ COMMITTED', async manager => {
			// トークンがまだないユーザーでも、全経路が同じ行で発行順を待つ。
			await manager.findOneOrFail(MiUser, {
				select: { id: true },
				where: { id: userId },
				lock: { mode: 'for_no_key_update' },
			});

			const reuse = legacySession && await manager.existsBy(MiAccessToken, { userId, appId: legacySession.appId });
			if (!reuse) {
				if (await manager.countBy(MiAccessToken, { userId }) >= accessTokenLimit) return false;

				const now = new Date();
				await manager.insert(MiAccessToken, {
					...data,
					id: this.idService.gen(now.getTime()),
					lastUsedAt: now,
					userId,
					appId: legacySession?.appId,
				});
			}
			if (legacySession) await manager.update(MiAuthSession, legacySession.id, { userId });
			return true;
		});
	}
}
