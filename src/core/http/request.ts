import axios, { type AxiosInstance, type AxiosRequestConfig } from "axios";
import { rewriteRequestToGateway } from "@/platform/gateway";
import { clientInstanceHeader } from "@/utils/clientInstance";

export const API_URL = String(import.meta.env["VITE_API_URL"]);

/** 由页面展示可重试错误状态时，避免再弹出重复的通用错误。鉴权处理仍走统一流程。 */
export type HemusicRequestConfig = AxiosRequestConfig & {
  skipErrorMessage?: boolean;
  /** 非幂等操作禁止刷新令牌后重放原请求。 */
  skipAuthRefresh?: boolean;
  _authRetried?: boolean;
  /** 请求发出时的登录身份；仅刷新 Token 不会改变身份。 */
  _authIdentityRevision?: number;
};

// 基础配置
const externalClient: AxiosInstance = axios.create({
  // 允许跨域
  withCredentials: true,
  // 超时时间
  timeout: 15000,
});

/** @internal 仅供 HTTP 拦截器注册和重试，业务接口使用 requestHemusic。 */
export const hemusicClient: AxiosInstance = axios.create({
  baseURL: API_URL,
  // 浏览器不能安全检查自动跨域重定向；API 重定向直接拒绝，避免实例标识外泄。
  adapter: "fetch",
  fetchOptions: { redirect: "error" },
  // 允许跨域
  withCredentials: true,
  // 超时时间
  timeout: 15000,
});

externalClient.interceptors.request.use((request) => {
  request.headers.delete(clientInstanceHeader);
  return rewriteRequestToGateway(request);
});

export const requestExternal = async <T = any>(config: AxiosRequestConfig): Promise<T> => {
  const { data } = await externalClient.request<T>(config);
  return data;
};

/** 已迁移接口显式指定响应类型；默认类型暂时兼容尚未迁移的旧接口。 */
export const requestHemusic = async <T = any>(config: HemusicRequestConfig): Promise<T> => {
  const { data } = await hemusicClient.request<T>(config);
  return data;
};
