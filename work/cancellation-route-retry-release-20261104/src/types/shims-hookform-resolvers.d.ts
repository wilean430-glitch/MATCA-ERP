declare module '@hookform/resolvers/zod' {
  import { Resolver } from 'react-hook-form';
  import { AnyZodObject } from 'zod';
  export function zodResolver<T extends AnyZodObject>(schema: T): Resolver<any>;
}
