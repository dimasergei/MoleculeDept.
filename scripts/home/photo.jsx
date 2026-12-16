// All gallery and order-summary photos are local, unoptimized fill images.
// Match their existing geometry outside the Next router.
export default function Photo({fill,unoptimized,style,...attrs}){
 return <img {...attrs} decoding="async" style={fill?{position:"absolute",inset:0,width:"100%",height:"100%",...style}:style}/>;
}
