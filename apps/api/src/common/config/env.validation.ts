import Joi from 'joi';
import {
  securityConfigurationErrors,
  type ProductionSecuritySettings,
} from './production-security';
export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),
  PORT: Joi.number().port().default(4000),
  WEB_ORIGIN: Joi.string().uri().required(),
  DATABASE_URL: Joi.string().required(),
  LIVEKIT_URL: Joi.string()
    .uri({ scheme: ['http', 'https', 'ws', 'wss'] })
    .required(),
  // Browser-facing LiveKit URL returned in media grants. LIVEKIT_URL stays the
  // API's own server-side URL. Unset: grants use LIVEKIT_URL.
  LIVEKIT_PUBLIC_URL: Joi.string()
    .uri({ scheme: ['http', 'https', 'ws', 'wss'] })
    .optional(),
  LIVEKIT_API_KEY: Joi.string().required(),
  LIVEKIT_API_SECRET: Joi.string().min(32).required(),
  LIVEKIT_PUBLISH_TOKEN_TTL_SECONDS: Joi.number()
    .integer()
    .min(60)
    .max(3600)
    .default(600),
  LIVEKIT_SUBSCRIBE_TOKEN_TTL_SECONDS: Joi.number()
    .integer()
    .min(60)
    .max(3600)
    .default(300),
  STAFF_LOGIN_MAX_ATTEMPTS: Joi.number().integer().positive().default(120),
  STAFF_LOGIN_WINDOW_SECONDS: Joi.number().integer().positive().default(60),
  STAFF_LOGIN_USERNAME_MAX_ATTEMPTS: Joi.number()
    .integer()
    .positive()
    .default(10),
  STAFF_LOGIN_USERNAME_WINDOW_SECONDS: Joi.number()
    .integer()
    .positive()
    .default(300),
  // Which reverse proxy may set X-Forwarded-For. Only `loopback` (development
  // Nginx on host networking) or `false` (default: trust no proxy).
  TRUST_PROXY: Joi.string().valid('false', 'loopback').default('false'),
  REDIS_HOST: Joi.string().default('localhost'),
  REDIS_PORT: Joi.number().port().default(6379),
  ADMISSION_MAX_ATTEMPTS: Joi.number().integer().positive().default(30),
  ADMISSION_WINDOW_SECONDS: Joi.number().integer().min(1).max(3600).default(60),
  JOIN_CODE_SECRET: Joi.string().min(32).required(),
  STAFF_JWT_SECRET: Joi.string().min(32).required(),
  JOIN_CODE_VALIDITY_MINUTES: Joi.number()
    .integer()
    .min(1)
    .max(1440)
    .default(120),
})
  .custom((settings: ProductionSecuritySettings, helpers) => {
    const errors = securityConfigurationErrors(settings);
    return errors.length
      ? helpers.error('any.custom', { errors: errors.join(' ') })
      : settings;
  })
  .messages({ 'any.custom': '{{#errors}}' });
