import { Field, Int, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class MonthlyStat {
  @Field(() => String)
  month!: string;

  @Field(() => String)
  currency!: string;

  @Field(() => String)
  income!: string;

  @Field(() => String)
  expense!: string;

  @Field(() => Int)
  count!: number;
}
