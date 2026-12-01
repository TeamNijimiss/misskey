/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import type { AuthSessionsRepository } from '@/models/_.js';
import { AccessTokenService } from '@/core/AccessTokenService.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import { DI } from '@/di-symbols.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['auth'],

	requireCredential: true,

	secure: true,

	errors: {
		tooManyAccessTokens: {
			message: 'Too many access tokens',
			code: 'TOO_MANY_ACCESS_TOKENS',
			id: '1df4bda3-191c-46f2-bb60-722e4f6fea68',
		},
		noSuchSession: {
			message: 'No such session.',
			code: 'NO_SUCH_SESSION',
			id: '9c72d8de-391a-43c1-9d06-08d29efde8df',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		token: { type: 'string' },
	},
	required: ['token'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.authSessionsRepository)
		private authSessionsRepository: AuthSessionsRepository,

		private accessTokenService: AccessTokenService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// Fetch token
			const session = await this.authSessionsRepository.findOne({
				where: { token: ps.token },
				relations: { app: true },
			});

			if (session?.app == null) {
				throw new ApiError(meta.errors.noSuchSession);
			}

			const accessToken = secureRndstr(32);

			const hash = crypto.createHash('sha256').update(accessToken + session.app.secret).digest('hex');
			const issued = await this.accessTokenService.issue(me.id, { token: accessToken, hash }, session);
			if (!issued) throw new ApiError(meta.errors.tooManyAccessTokens);
		});
	}
}
