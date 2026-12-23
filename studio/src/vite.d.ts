declare module '*?worker&inline' {
  export default class extends Worker {
    constructor()
  }
}
declare module '*?url' {
  const url: string
  export default url
}
declare module '*.css'
