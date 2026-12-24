// 외부로 안내해도 되는 오류만 구분한다. HTTP 응답 코드 결정은 서버에서 담당한다.
export class ServiceError extends Error {
  constructor(reason, message) {
    super(message)
    this.reason = reason
  }
}
