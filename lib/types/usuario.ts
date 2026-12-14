export interface UsuarioSistema {
  usuario: string;
  nombre: string;
  rol: string;
  caja?: string;
}

export interface RespuestaLoginExitosa extends UsuarioSistema {
  ok: true;
}
