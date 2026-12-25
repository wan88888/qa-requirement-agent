import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TokenVault } from './feishu-auth.js';
import { MODEL_PROVIDERS, modelConfigError, requestModel } from './integrations.js';
import { AppError } from './review.js';

export class ModelSettings {
  constructor(directory, initial, fetchImpl = fetch) {
    this.vault = new TokenVault(directory, 'model-settings.enc');
    this.initial = initial;
    this.fetch = fetchImpl;
    this.signingKey = randomBytes(32);
    const saved = this.vault.load();
    this.active = saved ? this.runtime(saved) : initial;
  }

  runtime(values) {
    const base = this.initial;
    const sameModel = base.provider === values.provider && base.baseUrl === values.baseUrl && base.model === values.model;
    return { ...base, ...values, pricing: sameModel ? base.pricing : null };
  }

  candidate(body) {
    if (typeof body?.provider !== 'string' || !Object.hasOwn(MODEL_PROVIDERS, body.provider)) throw new AppError('请选择服务商。');
    const { provider } = body, preset = MODEL_PROVIDERS[provider];
    const text = (field, limit) => {
      const value = body[field] ?? '';
      if (typeof value !== 'string' || value.length > limit || /[\r\n\0]/.test(value)) throw new AppError('模型配置字段格式无效。');
      return value.trim();
    };
    const baseUrl = text('baseUrl', 2048) || preset.baseUrl;
    const sameEndpoint = provider === this.active.provider && baseUrl === this.active.baseUrl;
    const key = text('key', 4096) || (sameEndpoint ? this.active.key : '');
    if (!key) throw new AppError('请填写此服务地址的 API Key。');
    const values = { provider, key, model: text('model', 256), baseUrl,
      mode: text('mode', 32) || preset.mode, outputFormat: text('outputFormat', 32) || preset.outputFormat,
      vision: body.vision === true };
    const error = modelConfigError({ llm: values });
    if (error) throw new AppError(error);
    return values;
  }

  signature(values, expires) {
    return createHmac('sha256', this.signingKey).update(JSON.stringify([values, expires])).digest();
  }

  async check(values) {
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
    const result = await requestModel({ name: 'connection_test', system: 'Return exactly the requested JSON.', input: 'Return {"ok":true}.', schema },
      { llm: { ...this.runtime(values), timeout: 30000 } }, this.fetch);
    if (result?.ok !== true) throw new AppError('模型已响应，但结构化输出校验失败。请检查模型或输出格式。', 502);
    const expires = Date.now() + 5 * 60_000;
    return { expires, proof: this.signature(values, expires).toString('hex') };
  }

  save(values, { expires, proof }) {
    if (!Number.isSafeInteger(expires) || Date.now() >= expires || typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)
      || !timingSafeEqual(this.signature(values, expires), Buffer.from(proof, 'hex'))) throw new AppError('请重新检测这份配置，再保存。', 409);
    this.vault.save(values);
    this.active = this.runtime(values);
    this.signingKey = randomBytes(32);
    return this.active;
  }
}
