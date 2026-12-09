import { Field, Int, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class Account {
  @Field(() => Int)
  id!: number;

  @Field(() => String)
  currency!: string;
}
