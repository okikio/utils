(module
 (memory (export "memory") 1)
 (func (export "scan") (param $size i32) (result i32)
  (local $i i32) (local $n i32)
  (block $end
   (loop $loop
    (br_if $end (i32.gt_u (i32.add (local.get $i) (i32.const 16)) (local.get $size)))
    (local.set $n (i32.add (local.get $n)
      (i32.popcnt (i8x16.bitmask (i8x16.eq (v128.load (local.get $i)) (i8x16.splat (i32.const 60)))))))
    (local.set $i (i32.add (local.get $i) (i32.const 16)))
    (br $loop)))
  (block $done
   (loop $tail
    (br_if $done (i32.ge_u (local.get $i) (local.get $size)))
    (local.set $n (i32.add (local.get $n) (i32.eq (i32.load8_u (local.get $i)) (i32.const 60))))
    (local.set $i (i32.add (local.get $i) (i32.const 1)))
    (br $tail)))
  (local.get $n)))
