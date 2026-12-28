import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().trim().email('Masukkan email yang valid'),
  password: z.string().min(1, 'Kata sandi wajib diisi'),
});

export const registerContractorSchema = z.object({
  orgName: z.string().trim().min(2, 'Nama organisasi minimal 2 karakter').max(200),
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(200),
  email: z.string().trim().email('Masukkan email yang valid').max(320),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter').max(128),
});

export type LoginValues = z.infer<typeof loginSchema>;
export type RegisterContractorValues = z.infer<typeof registerContractorSchema>;
