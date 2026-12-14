import type { UsuarioSistema } from "./usuario";

export type UsuarioCaja = UsuarioSistema;

export interface CiudadanoCaja {
  documento: string;
  documentoOriginal: string;
  cedula: string;
  pasaporte: string;
  nombreCompleto: string;
  nacionalidad: string;
  fechaRegistro?: string;
  primerNombre?: string;
  segundoNombre?: string;
  primerApellido?: string;
  segundoApellido?: string;
  ciudadNacimiento?: string;
  paisNacimiento?: string;
  estadoCivil?: string;
  genero?: string;
  correo?: string;
  telefono?: string;
  fechaNacimiento?: string;
}

export interface ActuacionCatalogo {
  codigo: string;
  actuacion: string;
  monto: string;
  abreviacion: string;
}

export interface ActuacionSeleccionada extends ActuacionCatalogo {
  id: number;
  observacionModificacion?: string;
  observacionSlae?: string;
}

export interface ResumenCaja {
  ok: boolean;
  recibosHoy: number;
  usdHoy: number;
  actuacionesHoy: number;
}

export interface TitularEspecial {
  tipo: "PASAPORTE" | "APOSTILLA" | "VISA";
  titular: string;
  pasaporte?: string;
  mismaPersona?: boolean;
  esNNA?: boolean;
  tieneObservacion?: boolean;
  observacion?: string;
}

export interface ActuacionRecibo {
  codigo: string;
  actuacion: string;
  monto: number;
  abreviacion?: string;
  id?: number;
  observacionModificacion?: string;
  observacionSlae?: string;
}

export interface DatosReciboGenerado {
  ok: true;
  correlativo: string;
  fecha: string;
  documento: string;
  nombre: string;
  correo?: string;
  usuario: string;
  actuaciones: ActuacionRecibo[];
  totalUSD: number;
  titularesEspeciales: TitularEspecial[];
  correoEnviado: boolean;
  errorCorreo: string;
  correoNoAplica: boolean;
  totalTurnosAnalista: number;
  transferenciaTurnosPendiente: boolean;
  errorTransferenciaTurnos: string;
}
